//! Tool search (`tool-search.ts`): with a large catalogue the executor starts with `find_tools`
//! only, and the tools it finds become callable from the next round on.

use crate::tools::tool::{AgentTool, ToolSet, define_tool, schema_hint_of};
use regex::Regex;
use serde_json::{Value, json};
use std::sync::{Arc, LazyLock};

pub const FIND_TOOLS_NAME: &str = "find_tools";

/// A tool as the catalogue lists it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolCatalogEntry {
    pub name: String,
    pub description: String,
    /// The MCP server of a `server__tool` name.
    pub server: Option<String>,
    pub read_only: bool,
    pub(crate) hint: String,
}

pub fn tool_catalog_of(tools: &ToolSet) -> Vec<ToolCatalogEntry> {
    tools
        .iter()
        .map(|(name, t)| ToolCatalogEntry {
            name: name.clone(),
            description: t.description.clone(),
            server: name
                .find("__")
                .filter(|i| *i > 0)
                .map(|i| name[..i].to_string()),
            read_only: t.read_only,
            hint: schema_hint_of(t),
        })
        .collect()
}

static CAMEL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"([a-z0-9])([A-Z])").unwrap());
static SPLIT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^a-z0-9]+").unwrap());
static SPACES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());

/// The lowercase words of a name or a sentence (camelCase split).
pub fn tokenize(s: &str) -> Vec<String> {
    let spaced = CAMEL.replace_all(s, "$1 $2").to_lowercase();
    SPLIT
        .split(&spaced)
        .filter(|w| !w.is_empty())
        .map(str::to_string)
        .collect()
}

fn hits(term: &str, words: &[String]) -> bool {
    words.iter().any(|w| {
        w == term
            || (term.len() >= 3
                && (w.starts_with(term) || (term.starts_with(w.as_str()) && w.len() >= 3)))
    })
}

/// The tools that match `query`, best first: a hit in the name counts 3, in the server 2, in the
/// description 1.
pub fn search_tools(
    catalog: &[ToolCatalogEntry],
    query: &str,
    server: Option<&str>,
    limit: Option<usize>,
) -> Vec<ToolCatalogEntry> {
    let mut terms = tokenize(query);
    let mut seen = std::collections::HashSet::new();
    terms.retain(|t| seen.insert(t.clone()));
    let cap = limit.unwrap_or(8).clamp(1, 20);
    let only = server.map(str::to_lowercase);
    let mut scored: Vec<(u32, usize)> = vec![];
    for (index, entry) in catalog.iter().enumerate() {
        if only.is_some() && entry.server.as_ref().map(|s| s.to_lowercase()) != only {
            continue;
        }
        let own = entry
            .server
            .as_ref()
            .map_or(entry.name.as_str(), |s| &entry.name[s.len() + 2..]);
        let (name_words, server_words, desc_words) = (
            tokenize(own),
            tokenize(entry.server.as_deref().unwrap_or("")),
            tokenize(&entry.description),
        );
        let mut score = 0;
        for term in &terms {
            score += 3 * u32::from(hits(term, &name_words));
            score += 2 * u32::from(hits(term, &server_words));
            score += u32::from(hits(term, &desc_words));
        }
        if terms.is_empty() && only.is_some() {
            score = 1;
        }
        if score > 0 {
            scored.push((score, index));
        }
    }
    scored.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    scored
        .into_iter()
        .take(cap)
        .map(|(_, i)| catalog[i].clone())
        .collect()
}

/// The catalogue as the planner sees it in search mode: names and a few words each, by server.
pub fn render_search_catalog(catalog: &[ToolCatalogEntry], budget: usize) -> String {
    if catalog.is_empty() {
        return "(no tools)".into();
    }
    let mut groups: indexmap::IndexMap<&str, Vec<&ToolCatalogEntry>> = indexmap::IndexMap::new();
    for e in catalog {
        groups
            .entry(e.server.as_deref().unwrap_or("(host)"))
            .or_default()
            .push(e);
    }
    let (mut lines, mut used, mut shown) = (vec![], 0usize, 0usize);
    'outer: for (server, entries) in &groups {
        let head = format!("[{server}] {} tool(s)", entries.len());
        if used + head.len() > budget {
            break;
        }
        used += head.len() + 1;
        lines.push(head);
        for e in entries {
            let flat = SPACES.replace_all(&e.description, " ").trim().to_string();
            let desc = crate::util::take16(&flat, 60);
            let line = if desc.is_empty() {
                format!("- {}", e.name)
            } else {
                format!("- {}: {desc}", e.name)
            };
            if used + line.len() > budget {
                continue 'outer;
            }
            used += line.len() + 1;
            lines.push(line);
            shown += 1;
        }
    }
    let rest = catalog.len() - shown;
    if rest > 0 {
        lines.push(format!(
            "… {rest} more tool(s) — the executor can find them with {FIND_TOOLS_NAME}"
        ));
    }
    lines.join("\n")
}

/// The `find_tools` tool over `catalog`; `on_found` gets the query and the names found.
pub fn create_find_tools_tool(
    catalog: Arc<Vec<ToolCatalogEntry>>,
    on_found: Arc<dyn Fn(&str, &[String], &crate::tools::tool::ToolCallContext) + Send + Sync>,
) -> AgentTool {
    let mut tool = define_tool(
        "Search the full tool catalogue by keywords and make the matching tools callable from the next step on. Use it whenever the tool you need is not in your current tool list.",
        json!({
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Keywords: what the tool should do"},
                "server": {"type": "string", "description": "Optional: only tools of this MCP server"},
                "limit": {"type": "number", "description": "Max results (default 8, max 20)"},
            },
            "required": ["query"],
            "additionalProperties": false,
        }),
        move |input, ctx| {
            let (catalog, on_found) = (catalog.clone(), on_found.clone());
            async move {
                let query = input.get("query").and_then(Value::as_str).unwrap_or("");
                let server = input.get("server").and_then(Value::as_str);
                let limit = input.get("limit").and_then(Value::as_f64).map(|l| l.floor().max(0.0) as usize);
                let found = search_tools(&catalog, query, server, limit);
                let names: Vec<String> = found.iter().map(|f| f.name.clone()).collect();
                on_found(query, &names, &ctx);
                let tools: Vec<Value> = found
                    .iter()
                    .map(|f| {
                        let mut o = serde_json::Map::new();
                        o.insert("name".into(), json!(f.name));
                        o.insert("description".into(), json!(f.description));
                        if let Some(s) = &f.server {
                            o.insert("server".into(), json!(s));
                        }
                        o.insert("readOnly".into(), json!(f.read_only));
                        o.insert("args".into(), json!(f.hint));
                        Value::Object(o)
                    })
                    .collect();
                Ok(json!({
                    "tools": tools,
                    "note": if found.is_empty() {
                        "No tool matched; try other keywords or a server name."
                    } else {
                        "These tools are now callable."
                    },
                }))
            }
        },
    )
    .read_only(true)
    .prompt_hint("{ query: string, server?: string, limit?: number }");
    tool.raw_input = true;
    tool
}
