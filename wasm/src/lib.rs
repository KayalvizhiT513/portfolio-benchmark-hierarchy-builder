use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use wasm_bindgen::prelude::*;

#[derive(Deserialize)]
struct Request {
    rows: Vec<Value>,
    dimensions: Vec<String>,
    parent: String,
}

#[derive(Serialize)]
struct Node {
    id: String,
    parent: String,
    name: String,
    origin: &'static str,
}

// Build with: wasm-pack build wasm --target web --out-dir ../public/wasm
// Kept optional so normal npm builds do not require Rust installed.
#[wasm_bindgen]
pub fn generate_paths_json(json: &str) -> Result<String, JsValue> {
    let request: Request = serde_json::from_str(json)
        .map_err(|error| JsValue::from_str(&error.to_string()))?;
    let mut seen = HashSet::<String>::new();
    let mut nodes = Vec::<Node>::new();
    for row in &request.rows {
        let mut parent = request.parent.clone();
        for dimension in &request.dimensions {
            let value = row
                .get(dimension)
                .and_then(Value::as_str)
                .ok_or_else(|| JsValue::from_str("Missing or invalid classification attribute"))?;
            if value.trim().is_empty() {
                return Err(JsValue::from_str("Missing classification attribute"));
            }
            let id = format!("{}/{}:{}", parent, dimension, value);
            if seen.insert(id.clone()) {
                nodes.push(Node {
                    id: id.clone(),
                    parent: parent.clone(),
                    name: value.to_string(),
                    origin: "generated",
                });
            }
            parent = id;
        }
    }
    serde_json::to_string(&nodes)
        .map_err(|error| JsValue::from_str(&error.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_unique_paths() {
        let json = r#"{"rows":[{"region":"US"},{"region":"US"},{"region":"India"}],"dimensions":["region"],"parent":"root"}"#;
        let output = generate_paths_json(json).unwrap();
        let nodes: Vec<Value> = serde_json::from_str(&output).unwrap();
        assert_eq!(nodes.len(), 2);
    }
}
