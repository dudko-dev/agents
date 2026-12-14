//! The JSON Schema subset the tool inputs and the structured outputs are checked against
//! (`type`, `enum`, `const`, `required`, `properties`, `additionalProperties`, `items`,
//! `minLength`, `anyOf` / `oneOf`). Returns the first problem as a sentence, or nothing.

use serde_json::Value;

fn type_of(v: &Value) -> &'static str {
    match v {
        Value::Null => "null",
        Value::String(_) => "string",
        Value::Bool(_) => "boolean",
        Value::Number(n) => {
            if n.is_i64()
                || n.is_u64()
                || n.as_f64()
                    .is_some_and(|f| f.is_finite() && f.fract() == 0.0)
            {
                "integer"
            } else {
                "number"
            }
        }
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

fn is_type(v: &Value, ty: &str) -> bool {
    let actual = type_of(v);
    if ty == "number" {
        actual == "number" || actual == "integer"
    } else {
        actual == ty
    }
}

fn at(path: &str) -> String {
    if path.is_empty() {
        "the value".into()
    } else {
        format!("\"{path}\"")
    }
}

fn allows_null(schema: Option<&Value>) -> bool {
    match schema.and_then(|s| s.get("type")) {
        Some(Value::String(t)) => t == "null",
        Some(Value::Array(a)) => a.iter().any(|t| t == "null"),
        _ => false,
    }
}

fn plain(v: &Value) -> String {
    crate::util::value_text(v)
}

/// The first way `value` breaks `schema`, or `None` when it fits.
pub fn validate_json_schema(schema: &Value, value: &Value, path: &str) -> Option<String> {
    if let Some(any) = schema
        .get("anyOf")
        .or_else(|| schema.get("oneOf"))
        .and_then(Value::as_array)
    {
        let problems: Vec<Option<String>> = any
            .iter()
            .filter(|s| s.is_object())
            .map(|s| validate_json_schema(s, value, path))
            .collect();
        if problems.iter().any(Option::is_none) {
            return None;
        }
        return problems.into_iter().next().flatten();
    }
    if let Some(ty) = schema.get("type") {
        let types: Vec<&str> = match ty {
            Value::Array(a) => a.iter().filter_map(Value::as_str).collect(),
            Value::String(s) => vec![s.as_str()],
            _ => vec![],
        };
        if !types.is_empty() && !types.iter().any(|t| is_type(value, t)) {
            return Some(format!(
                "{} must be {} (got {})",
                at(path),
                types.join(" or "),
                type_of(value)
            ));
        }
    }
    if let Some(c) = schema.get("const")
        && c != value
    {
        return Some(format!("{} must be {}", at(path), plain(c)));
    }
    if let (Value::String(s), Some(min)) = (value, schema.get("minLength").and_then(Value::as_u64))
        && (crate::util::len16(s) as u64) < min
    {
        return Some(format!(
            "{} must have at least {min} character(s)",
            at(path)
        ));
    }
    if let Some(en) = schema.get("enum").and_then(Value::as_array)
        && !en.contains(value)
    {
        let list: Vec<String> = en.iter().map(plain).collect();
        return Some(format!("{} must be one of {}", at(path), list.join(", ")));
    }
    if let Value::Object(map) = value {
        let props = schema.get("properties").and_then(Value::as_object);
        for r in schema
            .get("required")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let Some(r) = r.as_str() else { continue };
            let missing = match map.get(r) {
                None => true,
                Some(Value::Null) => !allows_null(props.and_then(|p| p.get(r))),
                Some(_) => false,
            };
            if missing {
                let p = if path.is_empty() {
                    r.to_string()
                } else {
                    format!("{path}.{r}")
                };
                return Some(format!("{} is required", at(&p)));
            }
        }
        for (key, v) in map {
            let p = if path.is_empty() {
                key.clone()
            } else {
                format!("{path}.{key}")
            };
            let sub = props.and_then(|p| p.get(key)).filter(|s| s.is_object());
            let sub = sub.or_else(|| schema.get("additionalProperties").filter(|s| s.is_object()));
            if let Some(sub) = sub
                && let Some(problem) = validate_json_schema(sub, v, &p)
            {
                return Some(problem);
            }
        }
    }
    if let (Value::Array(items), Some(item_schema)) =
        (value, schema.get("items").filter(|s| s.is_object()))
    {
        for (i, v) in items.iter().enumerate() {
            if let Some(problem) = validate_json_schema(item_schema, v, &format!("{path}[{i}]")) {
                return Some(problem);
            }
        }
    }
    None
}

/// `value` without the properties a closed object schema (`additionalProperties: false`) does
/// not name.
pub fn strip_unknown(schema: &Value, value: Value) -> Value {
    match value {
        Value::Object(map)
            if schema.get("properties").is_some_and(Value::is_object)
                && schema.get("additionalProperties") == Some(&Value::Bool(false)) =>
        {
            let props = schema["properties"]
                .as_object()
                .cloned()
                .unwrap_or_default();
            Value::Object(
                map.into_iter()
                    .filter_map(|(k, v)| {
                        let sub = props.get(&k)?;
                        Some((
                            k,
                            if sub.is_object() {
                                strip_unknown(sub, v)
                            } else {
                                v
                            },
                        ))
                    })
                    .collect(),
            )
        }
        Value::Array(items) if schema.get("items").is_some_and(Value::is_object) => Value::Array(
            items
                .into_iter()
                .map(|x| strip_unknown(&schema["items"], x))
                .collect(),
        ),
        other => other,
    }
}
