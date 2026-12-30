//! Read-only stdio adapter for the public Poly Haven catalog. No account or file access.
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::{self, BufRead, Write},
};
type Catalogs = HashMap<String, Value>;

fn get(path: &str) -> Result<Value, String> {
    let out = crate::engine::hidden("curl")
        .args([
            "-q",
            "-fsS",
            "--max-time",
            "25",
            "--max-filesize",
            "16777216",
            "-A",
            concat!(
                "Koordo/",
                env!("CARGO_PKG_VERSION"),
                " (https://koordo.dev; 3D asset discovery)"
            ),
            &format!("https://api.polyhaven.com/{path}"),
        ])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).into_owned());
    }
    serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())
}

fn search(catalog: &Value, query: &str) -> Result<Value, String> {
    let q = query.to_ascii_lowercase();
    let mut hits = vec![];
    for (id, item) in catalog.as_object().ok_or("Invalid Poly Haven catalog")? {
        let terms = format!(
            "{} {} {} {}",
            id, item["name"], item["categories"], item["tags"]
        )
        .to_ascii_lowercase();
        if q.split_whitespace().all(|word| terms.contains(word)) {
            hits.push(json!({"id":id,"name":item["name"],"polycount":item["polycount"],"categories":item["categories"],"page":format!("https://polyhaven.com/a/{id}")}));
            if hits.len() == 15 {
                break;
            }
        }
    }
    Ok(json!(hits))
}

fn call(cache: &mut Catalogs, params: &Value) -> Result<Value, String> {
    let args = &params["arguments"];
    match params["name"].as_str() {
        Some("search_assets") => {
            let kind = args["type"].as_str().ok_or("Missing type")?;
            if !matches!(kind, "models" | "textures" | "hdris") {
                return Err("Invalid type".into());
            }
            if !cache.contains_key(kind) {
                cache.insert(kind.into(), get(&format!("assets?t={kind}"))?);
            }
            search(&cache[kind], args["query"].as_str().unwrap_or(""))
        }
        Some("asset_files") => {
            let id = args["id"].as_str().ok_or("Missing id")?;
            if id.is_empty()
                || id.len() > 128
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
            {
                return Err("Invalid asset id".into());
            }
            let res = args["resolution"].as_str().unwrap_or("1k");
            let files = get(&format!("files/{id}"))?;
            let mut selected = serde_json::Map::new();
            for (kind, versions) in files.as_object().ok_or("Invalid Poly Haven response")? {
                if let Some(value) = versions.get(res) {
                    selected.insert(kind.clone(), value.clone());
                }
            }
            if selected.is_empty() {
                return Err("No files at this resolution. Try another size.".into());
            }
            Ok(Value::Object(selected))
        }
        _ => Err("Unknown tool".into()),
    }
}

fn reply(cache: &mut Catalogs, msg: &Value) -> Option<Value> {
    let id = msg.get("id")?;
    let result = match msg["method"].as_str()? {
        "initialize" => {
            json!({"protocolVersion":msg["params"]["protocolVersion"].as_str().unwrap_or("2025-06-18"),"capabilities":{"tools":{}},"serverInfo":{"name":"polyhaven","version":env!("CARGO_PKG_VERSION")}})
        }
        "ping" => json!({}),
        "tools/list" => json!({"tools":[
            {"name":"search_assets","description":"Find up to 15 Poly Haven CC0 assets by English keywords. Credit Poly Haven when showing results.","annotations":{"readOnlyHint":true},"inputSchema":{"type":"object","properties":{"type":{"type":"string","enum":["models","textures","hdris"]},"query":{"type":"string"}},"required":["type"]}},
            {"name":"asset_files","description":"List Poly Haven download URLs, sizes and dependencies for an exact catalog ID. Defaults to 1k. Does not download files.","annotations":{"readOnlyHint":true},"inputSchema":{"type":"object","properties":{"id":{"type":"string"},"resolution":{"type":"string","enum":["1k","2k","4k","8k","16k"]}},"required":["id"]}}
        ]}),
        "tools/call" => {
            let (error, text) = match call(cache, &msg["params"]) {
                Ok(v) => (false, format!("Poly Haven (CC0)\n{v}")),
                Err(e) => (true, e),
            };
            json!({"isError":error,"content":[{"type":"text","text":text}]})
        }
        _ => {
            return Some(
                json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"Method not found"}}),
            );
        }
    };
    Some(json!({"jsonrpc":"2.0","id":id,"result":result}))
}

pub fn serve() {
    let mut cache = Catalogs::new();
    let mut out = io::stdout().lock();
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let Ok(message) = serde_json::from_str(&line) else {
            continue;
        };
        if let Some(response) = reply(&mut cache, &message) {
            if writeln!(out, "{response}")
                .and_then(|_| out.flush())
                .is_err()
            {
                break;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tools_and_lookup() {
        let mut cache = Catalogs::new();
        assert!(reply(&mut cache, &json!({"method":"notifications/initialized"})).is_none());
        assert_eq!(
            reply(&mut cache, &json!({"id":0,"method":"tools/list"})).unwrap()["result"]["tools"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
        cache.insert(
            "models".into(),
            json!({"Chair_01":{"name":"Chair","tags":["wood"]},"Box":{"name":"Box"}}),
        );
        let result = call(
            &mut cache,
            &json!({"name":"search_assets","arguments":{"type":"models","query":"WOOD chair"}}),
        )
        .unwrap();
        assert_eq!(result[0]["id"], "Chair_01");
        assert!(
            call(
                &mut cache,
                &json!({"name":"asset_files","arguments":{"id":"../foo"}})
            )
            .is_err()
        );
    }
    #[test]
    #[ignore = "public API"]
    fn live_polyhaven() {
        let mut cache = Catalogs::new();
        for kind in ["models", "hdris", "textures"] {
            let hits = call(
                &mut cache,
                &json!({"name":"search_assets","arguments":{"type":kind}}),
            )
            .unwrap();
            let files = call(
                &mut cache,
                &json!({"name":"asset_files","arguments":{"id":hits[0]["id"]}}),
            )
            .unwrap();
            assert!(files.to_string().contains("https://dl.polyhaven.org/"));
        }
    }
}
