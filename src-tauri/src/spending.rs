//! Zużycie tokenów z ostatnich 30 dni: z logów, które agenci sami zapisują na tym komputerze, i cen z models.dev.
use crate::engine::{hidden, home};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime};

const DAYS: u64 = 30;

/// Jedna odpowiedź modelu. `input` to tylko tokeny spoza pamięci podręcznej.
#[derive(Clone, Default, Debug, PartialEq)]
struct Call {
    /// ta sama wiadomość bywa w kilku liniach i w kilku plikach (wznowiona rozmowa)
    id: String,
    /// „2026-12-23T02”, UTC; na dni dzieli dopiero okno, bo ono zna strefę czasową
    // ponytail: w strefach z połówką godziny część zużycia z okolic północy trafi do sąsiedniego dnia
    hour: String,
    provider: String,
    model: String,
    input: u64,
    output: u64,
    read: u64,
    write: u64,
    /// część `write` zapisana na godzinę (Claude), droższa od zwykłej
    write_1h: u64,
    fast: bool,
    /// koszt zapisany przez samego agenta
    cost: f64,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Row {
    hour: String,
    tool: &'static str,
    model: String,
    input: u64,
    output: u64,
    read: u64,
    write: u64,
    /// w dolarach według cennika API; brak, gdy nie znamy ceny modelu
    cost: Option<f64>,
}

#[derive(Serialize)]
pub struct Spending {
    rows: Vec<Row>,
    /// `false`: nie udało się pobrać cen
    prices: bool,
}

#[derive(Deserialize, Default, Clone)]
struct Price {
    #[serde(default)]
    input: f64,
    #[serde(default)]
    output: f64,
    cache_read: Option<f64>,
    cache_write: Option<f64>,
    #[serde(default)]
    tiers: Vec<Tier>,
}

#[derive(Deserialize, Clone)]
struct Tier {
    input: f64,
    output: f64,
    cache_read: Option<f64>,
    cache_write: Option<f64>,
    tier: Threshold,
}

#[derive(Deserialize, Clone)]
struct Threshold {
    #[serde(rename = "type")]
    kind: String,
    size: u64,
}

type Prices = HashMap<String, HashMap<String, Price>>;

/// Ceny za milion tokenów. Pobrane zostają do zamknięcia programu, nieudane pobranie próbujemy przy następnym otwarciu.
fn prices() -> Option<Arc<Prices>> {
    static CACHE: Mutex<Option<Arc<Prices>>> = Mutex::new(None);
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if cache.is_none() {
        let out = hidden("curl").args(["-s", "-f", "--compressed", "--max-time", "20", "-A", "Koordo", "https://models.dev/api.json"]).output().ok()?;
        *cache = Some(Arc::new(parse_prices(&out.stdout)?));
    }
    cache.clone()
}

fn parse_prices(json: &[u8]) -> Option<Prices> {
    #[derive(Deserialize)]
    struct Provider {
        #[serde(default)]
        models: HashMap<String, Model>,
    }
    #[derive(Deserialize)]
    struct Model {
        cost: Option<Value>,
    }
    let all: HashMap<String, Provider> = serde_json::from_slice(json).ok()?;
    let known = |models: HashMap<String, Model>| models.into_iter().filter_map(|(id, m)| Some((id, serde_json::from_value(m.cost?).ok()?))).collect();
    Some(all.into_iter().map(|(id, p)| (id, known(p.models))).collect())
}

fn cost(call: &Call, prices: &Prices) -> Option<f64> {
    if call.cost > 0.0 {
        return Some(call.cost);
    }
    let known = |provider: &str| prices.get(provider)?.get(&call.model);
    // w zapisach Qwen Code nie ma dostawcy, a mógł nim być plan Go
    let price = known(&call.provider).or_else(|| known("opencode-go").filter(|_| call.provider == "alibaba"))?;
    // długie zapytanie jest droższe w całości, razem z tym, co przyszło z pamięci podręcznej
    let prompt = call.input + call.read + call.write;
    let tier = price.tiers.iter().filter(|t| t.tier.kind == "context" && prompt > t.tier.size).max_by_key(|t| t.tier.size);
    let (input, output, read, write) = tier.map_or((price.input, price.output, price.cache_read, price.cache_write), |t| (t.input, t.output, t.cache_read, t.cache_write));
    let sum = call.input as f64 * input
        + call.output as f64 * output
        + call.read as f64 * read.unwrap_or(input)
        + (call.write - call.write_1h) as f64 * write.unwrap_or(input)
        // zapis na godzinę kosztuje u Anthropic dwa razy tyle co wejście
        + call.write_1h as f64 * input * 2.0;
    // tryb szybki: dwa razy drożej
    Some(sum * if call.fast { 2.0 } else { 1.0 } / 1e6)
}

fn call(at: &str, provider: &str, model: &str) -> Option<Call> {
    Some(Call { hour: at.get(..13)?.into(), provider: provider.into(), model: model.into(), ..Call::default() })
}

fn num(value: &Value) -> u64 {
    value.as_u64().unwrap_or(0)
}

/// Linie, w których jest któryś z napisów. Reszta pliku (treść rozmów) nie jest nawet rozbierana.
fn lines(file: impl std::io::Read, needles: &[&str], mut each: impl FnMut(Value)) {
    let mut reader = BufReader::with_capacity(256 * 1024, file);
    let mut line = Vec::new();
    while matches!({ line.clear(); reader.read_until(b'\n', &mut line) }, Ok(n) if n > 0) {
        let Ok(text) = std::str::from_utf8(&line) else { continue };
        if needles.iter().any(|n| text.contains(n)) {
            // ostatnia linia bywa urwana, bo agent właśnie ją pisze
            if let Ok(value) = serde_json::from_str(text) {
                each(value);
            }
        }
    }
}

fn claude(file: impl std::io::Read) -> Vec<Call> {
    let mut all = Vec::new();
    lines(file, &[r#""usage""#], |v| {
        let (m, u) = (&v["message"], &v["message"]["usage"]);
        let model = m["model"].as_str().unwrap_or_default();
        // `<synthetic>` to komunikaty samego Claude Code, nie modelu
        if v["type"] != "assistant" || !u.is_object() || model.starts_with('<') {
            return;
        }
        let Some(base) = call(v["timestamp"].as_str().unwrap_or_default(), "anthropic", model) else { return };
        let write = num(&u["cache_creation_input_tokens"]);
        all.push(Call {
            id: m["id"].as_str().unwrap_or_default().into(),
            input: num(&u["input_tokens"]),
            output: num(&u["output_tokens"]),
            read: num(&u["cache_read_input_tokens"]),
            write,
            write_1h: num(&u["cache_creation"]["ephemeral_1h_input_tokens"]).min(write),
            fast: u["speed"] == "fast",
            ..base
        });
    });
    all
}

fn codex(file: impl std::io::Read) -> Vec<Call> {
    let (mut all, mut model, mut total) = (Vec::new(), String::new(), Value::Null);
    lines(file, &[r#""turn_context""#, r#""token_count""#], |v| {
        let p = &v["payload"];
        if v["type"] == "turn_context" {
            model = p["model"].as_str().unwrap_or(&model).to_string();
        }
        let (info, last) = (&p["info"], &p["info"]["last_token_usage"]);
        // ten sam pomiar bywa zapisany drugi raz, gdy zmienią się tylko limity
        if p["type"] != "token_count" || !last.is_object() || info["total_token_usage"] == total {
            return;
        }
        total = info["total_token_usage"].clone();
        let Some(base) = call(v["timestamp"].as_str().unwrap_or_default(), "openai", &model) else { return };
        let (read, write) = (num(&last["cached_input_tokens"]), num(&last["cache_write_input_tokens"]));
        // u OpenAI wejście zawiera też to, co przyszło z pamięci podręcznej
        all.push(Call { input: num(&last["input_tokens"]).saturating_sub(read + write), output: num(&last["output_tokens"]), read, write, ..base });
    });
    all
}

fn qwen(file: impl std::io::Read) -> Vec<Call> {
    let mut all = Vec::new();
    lines(file, &[r#""usageMetadata""#], |v| {
        let u = &v["usageMetadata"];
        if v["type"] != "assistant" || !u.is_object() {
            return;
        }
        let Some(base) = call(v["timestamp"].as_str().unwrap_or_default(), "alibaba", v["model"].as_str().unwrap_or_default()) else { return };
        let read = num(&u["cachedContentTokenCount"]);
        all.push(Call {
            id: v["uuid"].as_str().unwrap_or_default().into(),
            input: num(&u["promptTokenCount"]).saturating_sub(read),
            // całość bez pytania, bo myślenie raz jest w odpowiedzi, a raz osobno
            output: num(&u["totalTokenCount"]).saturating_sub(num(&u["promptTokenCount"])).max(num(&u["candidatesTokenCount"])),
            read,
            ..base
        });
    });
    all
}

/// OpenCode trzyma rozmowy w bazie; starsza wersja w tabeli `message`, nowsza w `session_message`.
const OPENCODE: &str = "const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync(process.argv[1],{readOnly:true});
const v2=db.prepare(`select 1 from sqlite_master where name='session_message'`).get();
const j=(p)=>`json_extract(data,'$.${p}')`;
const rows=db.prepare(`select strftime('%Y-%m-%dT%H',time_created/1000,'unixepoch') hour, coalesce(${j('model.providerID')},${j('providerID')}) provider, coalesce(${j('model.id')},${j('modelID')}) model,
${j('cost')} cost, ${j('tokens.input')} input, coalesce(${j('tokens.output')},0)+coalesce(${j('tokens.reasoning')},0) output, ${j('tokens.cache.read')} read, ${j('tokens.cache.write')} write
from ${v2?'session_message':'message'} where time_created>? and ${v2?`type`:j('role')}='assistant' and ${j('tokens.input')} is not null`).all(Date.now()-process.argv[2]*864e5);
process.stdout.write(JSON.stringify(rows))";

fn opencode(json: &[u8]) -> Vec<Call> {
    let rows: Vec<Value> = serde_json::from_slice(json).unwrap_or_default();
    let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
    rows.iter()
        .map(|r| Call {
            hour: text(&r["hour"]),
            provider: text(&r["provider"]),
            model: text(&r["model"]),
            input: num(&r["input"]),
            output: num(&r["output"]),
            read: num(&r["read"]),
            write: num(&r["write"]),
            cost: r["cost"].as_f64().unwrap_or(0.0),
            ..Call::default()
        })
        .collect()
}

fn logs(dir: &Path, since: SystemTime, found: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        // dowiązań nie śledzimy, żeby nie wpaść w pętlę
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_dir() {
            logs(&path, since, found);
        } else if path.extension().is_some_and(|e| e == "jsonl") && std::fs::metadata(&path).and_then(|m| m.modified()).is_ok_and(|at| at >= since) {
            found.push(path);
        }
    }
}

type Reader = fn(std::fs::File) -> Vec<Call>;
/// Rozmiar i czas zmiany pliku oraz to, co z niego odczytano.
type Read = (u64, Option<SystemTime>, Arc<Vec<Call>>);

/// Wszystkie odpowiedzi z logów w folderze. Pliki bez zmian od ostatniego razu nie są czytane drugi raz.
fn scan(dir: &Path, since: SystemTime, read: Reader) -> Vec<Call> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, Read>>> = OnceLock::new();
    let cache = CACHE.get_or_init(Mutex::default);
    let mut files = Vec::new();
    logs(dir, since, &mut files);
    let one = |path: &PathBuf| -> Option<Arc<Vec<Call>>> {
        let file = std::fs::File::open(path).ok()?;
        let meta = file.metadata().ok()?;
        let (size, at) = (meta.len(), meta.modified().ok());
        if let Some((s, a, calls)) = cache.lock().unwrap_or_else(|e| e.into_inner()).get(path) {
            if *s == size && *a == at {
                return Some(calls.clone());
            }
        }
        let calls = Arc::new(read(file));
        cache.lock().unwrap_or_else(|e| e.into_inner()).insert(path.clone(), (size, at, calls.clone()));
        Some(calls)
    };
    // cztery wątki: setki megabajtów logów czytane po kolei trwałyby kilka sekund
    let next = std::sync::atomic::AtomicUsize::new(0);
    let work = || {
        let mut mine = Vec::new();
        while let Some(path) = files.get(next.fetch_add(1, std::sync::atomic::Ordering::Relaxed)) {
            mine.extend(one(path));
        }
        mine
    };
    std::thread::scope(|s| {
        let threads: Vec<_> = (0..4).map(|_| s.spawn(work)).collect();
        threads.into_iter().flat_map(|t| t.join().unwrap_or_default()).flat_map(|calls| calls.to_vec()).collect()
    })
}

/// Sumy na godzinę i model. Wiadomość zapisana kilka razy liczy się raz, z największą odpowiedzią (ostatni zapis jest pełny).
fn sum(tool: &'static str, mut calls: Vec<Call>, prices: &Prices) -> Vec<Row> {
    calls.sort_by_key(|c| std::cmp::Reverse(c.output));
    let mut seen = HashSet::new();
    let mut rows: BTreeMap<(String, String, String), Row> = BTreeMap::new();
    for c in &calls {
        if !c.id.is_empty() && !seen.insert(&c.id) {
            continue;
        }
        let row = rows.entry((c.hour.clone(), c.provider.clone(), c.model.clone())).or_insert_with(|| Row { hour: c.hour.clone(), tool, model: c.model.clone(), input: 0, output: 0, read: 0, write: 0, cost: None });
        row.input += c.input;
        row.output += c.output;
        row.read += c.read;
        row.write += c.write;
        if let Some(usd) = cost(c, prices) {
            row.cost = Some(row.cost.unwrap_or(0.0) + usd);
        }
    }
    rows.into_values().collect()
}

pub fn read() -> Spending {
    let since = SystemTime::now() - Duration::from_secs(DAYS * 86400);
    let (prices, claude, codex, qwen, opencode) = std::thread::scope(|s| {
        let prices = s.spawn(prices);
        let opencode = s.spawn(|| {
            let days = DAYS.to_string();
            crate::engine::opencode_db(OPENCODE, &[&days], 30).map(|out| opencode(&out)).unwrap_or_default()
        });
        let logs = (scan(&home(".claude/projects"), since, claude), scan(&home(".codex/sessions"), since, codex), scan(&home(".qwen/projects"), since, qwen));
        (prices.join().ok().flatten(), logs.0, logs.1, logs.2, opencode.join().unwrap_or_default())
    });
    let known = prices.is_some();
    let prices = prices.unwrap_or_default();
    let all = [("claude", claude), ("codex", codex), ("opencode", opencode), ("qwen", qwen)];
    Spending { rows: all.into_iter().flat_map(|(tool, calls)| sum(tool, calls, &prices)).collect(), prices: known }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn jsonl(lines: &[Value]) -> Vec<u8> {
        lines.iter().map(|l| format!("{l}\n")).collect::<String>().into_bytes()
    }

    #[test]
    fn counts_each_answer_once_and_prices_it() {
        let prices = parse_prices(json!({
            "anthropic": {"models": {"opus": {"cost": {"input": 4, "output": 20, "cache_read": 0.2, "cache_write": 5}}, "bez-ceny": {}}},
            "openai": {"models": {"sol": {"cost": {"input": 2, "output": 10, "cache_read": 0.1, "tiers": [{"input": 4, "output": 15, "cache_read": 0.2, "tier": {"type": "context", "size": 272000}}]}}}}
        }).to_string().as_bytes()).unwrap();
        let answer = |id: &str, model: &str, output: u64| json!({"type": "assistant", "timestamp": "2026-12-23T02:12:14.384Z", "message": {"id": id, "model": model, "usage": {
            "input_tokens": 1_000_000, "output_tokens": output, "cache_read_input_tokens": 1_000_000, "cache_creation_input_tokens": 2_000_000, "cache_creation": {"ephemeral_1h_input_tokens": 1_000_000}}}});
        let mut log = jsonl(&[answer("a", "opus", 5), answer("a", "opus", 1_000_000), answer("b", "<synthetic>", 9), answer("c", "bez-ceny", 9), json!({"type": "user", "message": {"content": "\"usage\""}})]);
        log.extend(br#"{"type":"assistant","message":{"usage""#); // urwana linia
        let rows = sum("claude", claude(&log[..]), &prices);
        assert_eq!(rows.len(), 2);
        assert_eq!((rows[0].model.as_str(), rows[0].cost), ("bez-ceny", None));
        // 4 wejście + 20 wyjście + 0,2 odczyt + 5 zapis + 8 zapis na godzinę
        assert_eq!((rows[1].hour.as_str(), rows[1].output), ("2026-12-23T02", 1_000_000));
        assert!((rows[1].cost.unwrap() - 37.2).abs() < 1e-9);

        let count = |total: u64, input: u64| json!({"type": "event_msg", "timestamp": "2026-12-23T03:00:00.000Z", "payload": {"type": "token_count", "info": {
            "total_token_usage": {"total_tokens": total}, "last_token_usage": {"input_tokens": input, "cached_input_tokens": 100_000, "output_tokens": 0}}}});
        let log = jsonl(&[json!({"type": "turn_context", "payload": {"model": "sol"}}), count(1, 200_000), count(1, 200_000), count(2, 300_000)]);
        let rows = sum("codex", codex(&log[..]), &prices);
        assert_eq!((rows.len(), rows[0].input, rows[0].read), (1, 300_000, 200_000));
        // 0,1 mln × 2 + 0,1 mln × 0,1, a drugie zapytanie ponad progiem: 0,2 mln × 4 + 0,1 mln × 0,2
        assert!((rows[0].cost.unwrap() - 1.03).abs() < 1e-9);
    }
}
