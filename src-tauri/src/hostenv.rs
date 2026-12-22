//! Zmienne z plików `.env` projektu w ustawieniach strony na Vercelu i Netlify. Pliki `.env*` nie trafiają na GitHuba
//! (Vercel CLI pomija też `.env.local`), więc bez tego budowanie na serwerze nie ma np. kluczy Supabase.
//! Publiczne (`VITE_*`, `NEXT_PUBLIC_*`…) i tak lądują w kodzie strony, więc dopisujemy je same; prywatne dopiero po kliknięciu.
//! Istniejących zmiennych nigdy nie nadpisujemy. Wartości idą przez plik tymczasowy, który od razu kasujemy, i nie trafiają do logu.

use crate::engine::tr;
use std::path::Path;

#[derive(Clone, Copy, PartialEq, Debug, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Host {
    Vercel,
    Netlify,
}

/// Nazwy zmiennych, które strona już ma; `None`, gdy nie wiadomo (wtedy niczego nie wysyłamy).
fn existing(host: Host, folder: &Path) -> Option<Vec<String>> {
    match host {
        Host::Vercel => {
            let id = crate::vercel::project_id(folder)?;
            let out = crate::vercel::cli(folder, &["api", &format!("/v10/projects/{id}/env")], 60);
            let all = crate::check::json_in(&out.output).filter(|_| out.ok)?;
            Some(all["envs"].as_array()?.iter().filter_map(|e| e["key"].as_str().map(String::from)).collect())
        }
        Host::Netlify => {
            if !crate::netlify::configured(folder) {
                return None;
            }
            // odpowiedź ma też wartości; bierzemy same nazwy i nigdzie jej nie pokazujemy
            let out = crate::netlify::cli(folder, &["env:list", "--json"], 120);
            let all = crate::check::json_in(&out.output).filter(|_| out.ok)?;
            Some(all.as_object()?.keys().cloned().collect())
        }
    }
}

/// Zmienne z `.env`, których strona nie ma: publiczne albo prywatne (bez zmiennych narzędzi, jak przy Cloudflare).
pub fn missing(host: Host, folder: &Path, public: bool) -> Vec<String> {
    let local: Vec<String> = crate::cloud::local_env(folder).into_keys().filter(|n| if public { crate::cloud::is_public(n) } else { crate::cloud::is_secret(n) }).collect();
    if local.is_empty() {
        return local;
    }
    let Some(there) = existing(host, folder) else { return vec![] };
    local.into_iter().filter(|n| !there.contains(n)).collect()
}

/// Dopisuje wskazane zmienne, ale tylko te, których strona nadal nie ma. Zwraca, ile dopisano.
pub fn send(host: Host, folder: &Path, names: &[String]) -> Result<usize, String> {
    let env = crate::cloud::local_env(folder);
    let mut absent = missing(host, folder, true);
    absent.extend(missing(host, folder, false));
    let chosen: Vec<(&String, &String)> = names.iter().filter(|n| absent.contains(n)).filter_map(|n| Some((n, env.get(n)?))).collect();
    if chosen.is_empty() {
        return Ok(0);
    }
    let file = std::env::temp_dir().join(format!("koordo-env-{}.tmp", getrandom::u64().map_err(|e| e.to_string())?));
    let body = match host {
        Host::Vercel => serde_json::to_string(&chosen.iter().map(|(k, v)| serde_json::json!({ "key": k, "value": v, "type": "encrypted", "target": ["production", "preview", "development"] })).collect::<Vec<_>>()).map_err(|e| e.to_string())?,
        Host::Netlify => dotenv(&chosen),
    };
    std::fs::write(&file, body).map_err(|e| e.to_string())?;
    let path = file.to_string_lossy().into_owned();
    let result = match host {
        Host::Vercel => crate::vercel::project_id(folder).map(|id| crate::vercel::cli(folder, &["api", &format!("/v10/projects/{id}/env"), "-X", "POST", "--input", &path], 120)),
        Host::Netlify => Some(crate::netlify::cli(folder, &["env:import", &path], 180)),
    };
    let _ = std::fs::remove_file(&file);
    // odpowiedź może zawierać wartości, więc błąd bez jej treści
    match result {
        Some(out) if out.ok => Ok(chosen.len()),
        _ => Err(tr("Could not add the variables to the site.", "Nie udało się dodać zmiennych do strony.", "No se pudieron añadir las variables al sitio.").into()),
    }
}

/// Publiczne zmienne dopisywane same po wdrożeniu i po włączeniu wdrażania z GitHuba.
pub fn sync_public(host: Host, folder: &Path) -> usize {
    let names = missing(host, folder, true);
    if names.is_empty() { 0 } else { send(host, folder, &names).unwrap_or(0) }
}

/// Plik .env dla `netlify env:import`: wartości w cudzysłowie, żeby znaki `#`, `=` i spacje przeszły bez zmian.
fn dotenv(pairs: &[(&String, &String)]) -> String {
    pairs.iter().map(|(k, v)| format!("{k}=\"{}\"\n", v.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', "\\n"))).collect()
}

#[cfg(test)]
mod tests {
    #[test]
    fn writes_values_in_quotes() {
        let (a, b, c, d) = ("A".to_string(), "x=1 #2".to_string(), "B".to_string(), "say \"hi\"".to_string());
        assert_eq!(super::dotenv(&[(&a, &b), (&c, &d)]), "A=\"x=1 #2\"\nB=\"say \\\"hi\\\"\"\n");
    }

    #[test]
    fn sends_nothing_without_a_linked_site() {
        let dir = std::env::temp_dir().join(format!("koordo-hostenv-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(".env.local"), "VITE_URL=https://x\nAPI_KEY=secret\n").unwrap();
        // bez .vercel/project.json nie wiadomo, co strona ma, więc nic nie jest „brakujące”
        assert!(super::missing(super::Host::Vercel, &dir, true).is_empty());
        assert!(super::missing(super::Host::Vercel, &dir, false).is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
