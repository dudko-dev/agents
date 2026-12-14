//! The reader of a `SKILL.md`'s frontmatter (the MCP SDK's `ext/skills/frontmatter.ts`, as the
//! Dart port carries it): a YAML subset turned into JSON - block mappings and sequences, plain,
//! quoted and block scalars, one-line flow collections, the core schema's nulls, booleans and
//! numbers.

use regex::Regex;
use serde_json::{Map, Value};
use std::sync::LazyLock;

const MAX_DEPTH: usize = 32;
const TAB_INDENT: &str = "tabs cannot be used for indentation";
const UNCLOSED_QUOTE: &str =
    "a quoted value must close on the same line (multi-line quoted values are not supported)";

fn fail<T>(message: &str, line: Option<usize>) -> Result<T, String> {
    Err(match line {
        Some(no) => format!("line {no}: {message}"),
        None => message.to_string(),
    })
}

static CLOSE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^---[\t ]*$").unwrap());
static COMMENT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\t ]#").unwrap());
static PLAIN_COLON: LazyLock<Regex> = LazyLock::new(|| Regex::new(r":(?:[\t ]|$)").unwrap());
static BLOCK_HEADER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^([>|])([+-]?)(?:[\t ]+#.*)?[\t ]*$").unwrap());
static BLOCK_INDICATOR: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[>|][+-]?\d|^[>|]\d").unwrap());
static NULL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?:~|null|Null|NULL)$").unwrap());
static INT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[+-]?\d+$").unwrap());
static FLOAT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[+-]?(?:\.\d+|\d+(?:\.\d*)?)(?:[Ee][+-]?\d+)?$").unwrap());
static OCT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^0o[0-7]+$").unwrap());
static HEX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^0x[\dA-Fa-f]+$").unwrap());
static NOT_FINITE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(?:[+-]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$").unwrap());

/// Splits `SKILL.md` into its frontmatter YAML and markdown body.
pub fn split_mcp_skill_frontmatter(markdown: &str) -> Result<(String, String), String> {
    let text = markdown.replace("\r\n", "\n");
    let text = text.strip_prefix('\u{FEFF}').unwrap_or(&text);
    let Some(rest) = text.strip_prefix("---\n") else {
        return fail("SKILL.md must begin with a \"---\" line", Some(1));
    };
    let Some(close) = CLOSE.find(rest) else {
        return fail("frontmatter has no closing \"---\" line", None);
    };
    let body = &rest[close.end()..];
    Ok((
        rest[..close.start()].to_string(),
        body.strip_prefix('\n').unwrap_or(body).to_string(),
    ))
}

/// Splits and parses `SKILL.md`: its frontmatter and its body.
pub fn parse_mcp_skill_markdown(markdown: &str) -> Result<(Map<String, Value>, String), String> {
    let (yaml, body) = split_mcp_skill_frontmatter(markdown)?;
    Ok((parse_frontmatter_yaml(&yaml, 2)?, body))
}

#[derive(Clone)]
struct Line {
    no: usize,
    indent: usize,
    text: String,
    raw: String,
}

fn trim_white_start(text: &str) -> &str {
    text.trim_start_matches([' ', '\t'])
}

fn trim_white_end(text: &str) -> &str {
    text.trim_end_matches([' ', '\t'])
}

fn is_skippable(l: &Line) -> bool {
    l.text.is_empty() || l.text.starts_with('#')
}

fn is_tab_indented(l: &Line) -> bool {
    l.raw[l.indent..].starts_with('\t')
}

fn is_sequence_item(text: &str) -> bool {
    text == "-" || text.starts_with("- ") || text.starts_with("-\t")
}

/// Parses frontmatter YAML into a JSON object.
pub fn parse_frontmatter_yaml(yaml: &str, first_line: usize) -> Result<Map<String, Value>, String> {
    let mut raws: Vec<&str> = yaml.split('\n').collect();
    if raws.last() == Some(&"") {
        raws.pop();
    }
    let lines = raws
        .iter()
        .enumerate()
        .map(|(i, raw)| Line {
            no: first_line + i,
            indent: raw.len() - raw.trim_start_matches(' ').len(),
            text: trim_white_start(raw).to_string(),
            raw: raw.to_string(),
        })
        .collect();
    Parser { lines, index: 0 }.document()
}

struct Parser {
    lines: Vec<Line>,
    index: usize,
}

impl Parser {
    fn document(&mut self) -> Result<Map<String, Value>, String> {
        let Some(first) = self.peek()? else {
            return Ok(Map::new());
        };
        if first.text.starts_with('\u{FEFF}') {
            return fail(
                "a byte order mark inside the frontmatter is not supported",
                Some(first.no),
            );
        }
        if is_sequence_item(&first.text) || match_key(&first.text, first.no)?.is_none() {
            return fail(
                "frontmatter must be a mapping of keys to values",
                Some(first.no),
            );
        }
        let map = self.mapping(first.indent, 0)?;
        if let Some(extra) = self.peek()? {
            return fail("unexpected content", Some(extra.no));
        }
        Ok(map)
    }

    fn line_no(&self) -> Option<usize> {
        self.lines.get(self.index).map(|l| l.no)
    }

    fn peek(&mut self) -> Result<Option<Line>, String> {
        while self.index < self.lines.len() && is_skippable(&self.lines[self.index]) {
            self.index += 1;
        }
        let Some(line) = self.lines.get(self.index) else {
            return Ok(None);
        };
        if is_tab_indented(line) {
            return fail(TAB_INDENT, Some(line.no));
        }
        Ok(Some(line.clone()))
    }

    fn mapping(&mut self, indent: usize, depth: usize) -> Result<Map<String, Value>, String> {
        assert_depth(depth, self.line_no())?;
        let mut map = Map::new();
        while let Some(line) = self.peek()? {
            if line.indent < indent {
                break;
            }
            if line.indent > indent {
                return fail("unexpected indentation", Some(line.no));
            }
            if is_sequence_item(&line.text) {
                break;
            }
            let Some((key, rest)) = match_key(&line.text, line.no)? else {
                return fail("expected \"key: value\"", Some(line.no));
            };
            if map.contains_key(&key) {
                return fail(&format!("duplicate key \"{key}\""), Some(line.no));
            }
            self.index += 1;
            let value = self.value(&rest, line.no, indent, depth + 1, true)?;
            map.insert(key, value);
        }
        Ok(map)
    }

    fn sequence(&mut self, indent: usize, depth: usize) -> Result<Vec<Value>, String> {
        assert_depth(depth, self.line_no())?;
        let mut items = vec![];
        while let Some(line) = self.peek()? {
            if line.indent < indent {
                break;
            }
            if line.indent > indent {
                return fail("unexpected indentation", Some(line.no));
            }
            if !is_sequence_item(&line.text) {
                break;
            }
            let after = &line.text[1..];
            let rest = trim_white_start(after);
            let column = line.indent + 1 + (after.len() - rest.len());
            if !rest.is_empty()
                && !rest.starts_with('#')
                && (is_sequence_item(rest) || match_key(rest, line.no)?.is_some())
            {
                if after.trim_start_matches(' ').starts_with('\t') {
                    return fail(TAB_INDENT, Some(line.no));
                }
                self.lines[self.index] = Line {
                    no: line.no,
                    indent: column,
                    text: rest.to_string(),
                    raw: line.raw.clone(),
                };
                items.push(if is_sequence_item(rest) {
                    Value::Array(self.sequence(column, depth + 1)?)
                } else {
                    Value::Object(self.mapping(column, depth + 1)?)
                });
                continue;
            }
            self.index += 1;
            items.push(self.value(rest, line.no, indent, depth + 1, false)?);
        }
        Ok(items)
    }

    fn value(
        &mut self,
        rest: &str,
        no: usize,
        parent_indent: usize,
        depth: usize,
        allow_compact_sequence: bool,
    ) -> Result<Value, String> {
        if rest.is_empty() || rest.starts_with('#') {
            return Ok(match self.peek()? {
                Some(next) if next.indent > parent_indent => self.indented(parent_indent, depth)?,
                Some(next)
                    if allow_compact_sequence
                        && next.indent == parent_indent
                        && is_sequence_item(&next.text) =>
                {
                    Value::Array(self.sequence(parent_indent, depth)?)
                }
                _ => Value::Null,
            });
        }
        let first = rest.chars().next().unwrap_or(' ');
        if first == '|' || first == '>' {
            return self
                .block_scalar(rest, no, parent_indent)
                .map(Value::String);
        }
        if first == '"' || first == '\'' {
            let chars: Vec<char> = rest.chars().collect();
            let (value, end) = read_quoted(&chars, no)?;
            expect_only_comment(&chars[end..].iter().collect::<String>(), no)?;
            return Ok(Value::String(value));
        }
        if first == '[' || first == '{' {
            let chars: Vec<char> = rest.chars().collect();
            let (value, end) = read_flow(&chars, 0, no, depth)?;
            expect_only_comment(&chars[end..].iter().collect::<String>(), no)?;
            return Ok(value);
        }
        if "&*!".contains(first) {
            return fail("anchors, aliases and tags are not supported", Some(no));
        }
        if "%@`,]}".contains(first) {
            return fail(
                &format!("\"{first}\" cannot start a plain value; quote it"),
                Some(no),
            );
        }
        if is_sequence_item(rest)
            || rest == "?"
            || rest.starts_with("? ")
            || rest.starts_with("?\t")
        {
            return fail("a nested collection must start on its own line", Some(no));
        }
        self.plain(rest, no, parent_indent)
    }

    fn indented(&mut self, parent_indent: usize, depth: usize) -> Result<Value, String> {
        let Some(line) = self.peek()? else {
            return Ok(Value::Null);
        };
        if is_sequence_item(&line.text) {
            return Ok(Value::Array(self.sequence(line.indent, depth)?));
        }
        if match_key(&line.text, line.no)?.is_some() {
            return Ok(Value::Object(self.mapping(line.indent, depth)?));
        }
        self.index += 1;
        self.value(&line.text, line.no, parent_indent, depth, false)
    }

    fn plain(&mut self, first: &str, no: usize, parent_indent: usize) -> Result<Value, String> {
        let mut value = strip_comment(first).to_string();
        assert_plain(&value, no)?;
        let mut commented = COMMENT.is_match(first);
        let mut blanks = 0;
        while let Some(next) = self.lines.get(self.index) {
            if next.text.is_empty() {
                blanks += 1;
                self.index += 1;
                continue;
            }
            if next.indent <= parent_indent || next.text.starts_with('#') {
                break;
            }
            if is_tab_indented(next) {
                return fail(TAB_INDENT, Some(next.no));
            }
            if commented {
                return fail(
                    "a comment ends a plain value; quote a value that continues past it",
                    Some(next.no),
                );
            }
            let part = strip_comment(&next.text);
            assert_plain(part, next.no)?;
            commented = COMMENT.is_match(&next.text);
            if blanks > 0 {
                value.push_str(&"\n".repeat(blanks));
            } else {
                value.push(' ');
            }
            value.push_str(part);
            blanks = 0;
            self.index += 1;
        }
        resolve_plain(&value, no)
    }

    fn block_scalar(
        &mut self,
        header: &str,
        no: usize,
        parent_indent: usize,
    ) -> Result<String, String> {
        let Some(m) = BLOCK_HEADER.captures(header) else {
            return fail(
                if BLOCK_INDICATOR.is_match(header) {
                    "block scalar indentation indicators are not supported"
                } else {
                    "invalid block scalar header"
                },
                Some(no),
            );
        };
        let mut contents: Vec<String> = vec![];
        let mut content_indent: Option<usize> = None;
        let mut leading_width = 0;
        while let Some(next) = self.lines.get(self.index) {
            let spaces_only = next.indent == next.raw.len();
            if content_indent.is_none() && !spaces_only && next.indent > parent_indent {
                content_indent = Some(next.indent);
                if leading_width > next.indent {
                    return fail(
                        "a leading blank line is indented more than the block scalar content",
                        Some(next.no),
                    );
                }
            }
            match content_indent {
                Some(ci) if next.indent >= ci => contents.push(next.raw[ci..].to_string()),
                _ if spaces_only => {
                    if content_indent.is_none() && next.indent > leading_width {
                        leading_width = next.indent;
                    }
                    contents.push(String::new());
                }
                _ if is_tab_indented(next) => return fail(TAB_INDENT, Some(next.no)),
                _ => break,
            }
            self.index += 1;
        }
        Ok(fold_block(&contents, &m[1] == ">", &m[2]))
    }
}

fn assert_depth(depth: usize, line: Option<usize>) -> Result<(), String> {
    if depth > MAX_DEPTH {
        return fail(
            &format!("nesting deeper than {MAX_DEPTH} levels is not supported"),
            line,
        );
    }
    Ok(())
}

fn check_key(key: String, no: usize) -> Result<String, String> {
    if key == "__proto__" {
        return fail("the key \"__proto__\" is not supported", Some(no));
    }
    Ok(key)
}

/// The key of a `key: value` line and what follows it, or `None` when the line is not one.
fn match_key(text: &str, no: usize) -> Result<Option<(String, String)>, String> {
    let Some(first) = text.chars().next() else {
        return Ok(None);
    };
    if first == '"' || first == '\'' {
        let chars: Vec<char> = text.chars().collect();
        let (value, end) = read_quoted(&chars, no)?;
        let after: String = chars[end..].iter().collect();
        if after == ":" || after.starts_with(": ") || after.starts_with(":\t") {
            return Ok(Some((
                check_key(value, no)?,
                trim_white_start(&after[1..]).to_string(),
            )));
        }
        return Ok(None);
    }
    if first == '?' {
        return fail("complex keys (\"?\") are not supported", Some(no));
    }
    if "[]{}&*!|>%@`#,".contains(first) {
        return Ok(None);
    }
    let bytes = text.as_bytes();
    for (i, c) in bytes.iter().enumerate() {
        if *c == b'#' && i > 0 && matches!(bytes[i - 1], b' ' | b'\t') {
            return Ok(None);
        }
        if *c == b':' && matches!(bytes.get(i + 1), None | Some(b' ' | b'\t')) {
            let key = trim_white_end(&text[..i]);
            if key.is_empty() {
                return Ok(None);
            }
            if !resolve_plain(key, no)?.is_string() {
                return fail(
                    &format!("key \"{key}\" must be a string; quote it"),
                    Some(no),
                );
            }
            return Ok(Some((
                check_key(key.to_string(), no)?,
                trim_white_start(&text[i + 1..]).to_string(),
            )));
        }
    }
    Ok(None)
}

fn assert_plain(text: &str, no: usize) -> Result<(), String> {
    if PLAIN_COLON.is_match(text) {
        return fail(
            "a plain value cannot contain \": \"; quote the value",
            Some(no),
        );
    }
    Ok(())
}

fn strip_comment(text: &str) -> &str {
    trim_white_end(match COMMENT.find(text) {
        Some(m) => &text[..m.start()],
        None => text,
    })
}

fn expect_only_comment(after: &str, no: usize) -> Result<(), String> {
    let rest = trim_white_start(after);
    if rest.is_empty() || (rest.starts_with('#') && rest.len() < after.len()) {
        return Ok(());
    }
    fail("unexpected text after the value", Some(no))
}

fn resolve_plain(text: &str, no: usize) -> Result<Value, String> {
    if text.is_empty() || NULL.is_match(text) {
        return Ok(Value::Null);
    }
    if matches!(text, "true" | "True" | "TRUE") {
        return Ok(Value::Bool(true));
    }
    if matches!(text, "false" | "False" | "FALSE") {
        return Ok(Value::Bool(false));
    }
    let number: Option<f64> = if INT.is_match(text) {
        if let Ok(n) = text.trim_start_matches('+').parse::<i64>() {
            return Ok(Value::from(n));
        }
        text.parse().ok()
    } else if FLOAT.is_match(text) {
        text.trim_end_matches('.').parse().ok()
    } else if OCT.is_match(text) {
        u64::from_str_radix(&text[2..], 8).ok().map(|n| n as f64)
    } else if HEX.is_match(text) {
        u64::from_str_radix(&text[2..], 16).ok().map(|n| n as f64)
    } else if NOT_FINITE.is_match(text) {
        Some(f64::NAN)
    } else {
        return Ok(Value::String(text.to_string()));
    };
    let Some(number) = number.filter(|n| n.is_finite()) else {
        return fail(
            &format!("\"{text}\" cannot be represented in JSON; quote it"),
            Some(no),
        );
    };
    // A whole number is the same value however it was written (JSON has one number type).
    if number == number.trunc() && number.abs() < 9_007_199_254_740_992.0 {
        return Ok(Value::from(number as i64));
    }
    Ok(serde_json::Number::from_f64(number)
        .map(Value::Number)
        .unwrap_or(Value::Null))
}

fn simple_escape(code: char) -> Option<char> {
    Some(match code {
        '0' => '\0',
        'a' => '\u{7}',
        'b' => '\u{8}',
        't' | '\t' => '\t',
        'n' => '\n',
        'v' => '\u{B}',
        'f' => '\u{C}',
        'r' => '\r',
        'e' => '\u{1B}',
        ' ' => ' ',
        '"' => '"',
        '/' => '/',
        '\\' => '\\',
        'N' => '\u{85}',
        '_' => '\u{A0}',
        'L' => '\u{2028}',
        'P' => '\u{2029}',
        _ => return None,
    })
}

/// A quoted scalar that starts at `text[0]`: its value and the index after its closing quote.
fn read_quoted(text: &[char], no: usize) -> Result<(String, usize), String> {
    let quote = text[0];
    let mut value = String::new();
    let mut i = 1;
    while i < text.len() {
        let c = text[i];
        if quote == '\'' {
            if c == '\'' {
                if text.get(i + 1) == Some(&'\'') {
                    value.push('\'');
                    i += 2;
                    continue;
                }
                return Ok((value, i + 1));
            }
            value.push(c);
            i += 1;
            continue;
        }
        if c == '"' {
            return Ok((value, i + 1));
        }
        if c == '\\' {
            let Some(&code) = text.get(i + 1) else {
                return fail(UNCLOSED_QUOTE, Some(no));
            };
            if let Some(simple) = simple_escape(code) {
                value.push(simple);
                i += 2;
                continue;
            }
            let width = match code {
                'x' => 2,
                'u' => 4,
                'U' => 8,
                _ => return fail(&format!("unknown escape \"\\{code}\""), Some(no)),
            };
            let hex: String = text.iter().skip(i + 2).take(width).collect();
            let decoded = (hex.chars().count() == width)
                .then(|| u32::from_str_radix(&hex, 16).ok())
                .flatten()
                .and_then(char::from_u32);
            let Some(decoded) = decoded else {
                return fail(&format!("invalid escape \"\\{code}{hex}\""), Some(no));
            };
            value.push(decoded);
            i += 2 + width;
            continue;
        }
        value.push(c);
        i += 1;
    }
    fail(UNCLOSED_QUOTE, Some(no))
}

const UNCLOSED_FLOW: &str = "a flow collection must close on the same line";
const FLOW_SEPARATORS: &str = " \t,[]{}";

fn skip_spaces(text: &[char], mut i: usize) -> usize {
    while matches!(text.get(i), Some(' ' | '\t')) {
        i += 1;
    }
    i
}

fn text_of(chars: &[char]) -> String {
    chars.iter().collect()
}

/// A one-line flow collection that opens at `start`: its value and where it ends.
fn read_flow(
    text: &[char],
    start: usize,
    no: usize,
    depth: usize,
) -> Result<(Value, usize), String> {
    assert_depth(depth, Some(no))?;
    let sequence = text[start] == '[';
    let close = if sequence { ']' } else { '}' };
    let mut list: Vec<Value> = vec![];
    let mut map: Map<String, Value> = Map::new();
    let mut i = skip_spaces(text, start + 1);
    loop {
        if text.get(i) == Some(&close) && list.is_empty() && map.is_empty() {
            break;
        }
        if sequence {
            let (item, end) = read_flow_value(text, i, no, depth)?;
            list.push(item);
            i = skip_spaces(text, end);
        } else {
            let (key, end) = read_flow_key(text, i, no)?;
            let (item, end) = read_flow_value(text, end + 1, no, depth)?;
            if map.contains_key(&key) {
                return fail(&format!("duplicate key \"{key}\""), Some(no));
            }
            map.insert(key, item);
            i = skip_spaces(text, end);
        }
        match text.get(i) {
            None => return fail(UNCLOSED_FLOW, Some(no)),
            Some(',') => {
                i = skip_spaces(text, i + 1);
                if text.get(i) == Some(&close) {
                    break;
                }
            }
            Some(c) if *c == close => break,
            Some(c) => {
                return fail(
                    &format!("unexpected \"{c}\" in a flow collection"),
                    Some(no),
                );
            }
        }
    }
    let value = if sequence {
        Value::Array(list)
    } else {
        Value::Object(map)
    };
    Ok((value, i + 1))
}

/// A key of a flow mapping: the key and the place of its colon.
fn read_flow_key(text: &[char], start: usize, no: usize) -> Result<(String, usize), String> {
    let i = skip_spaces(text, start);
    let Some(&c) = text.get(i) else {
        return fail(UNCLOSED_FLOW, Some(no));
    };
    if c == '"' || c == '\'' {
        let (value, end) = read_quoted(&text[i..], no)?;
        let colon = skip_spaces(text, i + end);
        if text.get(colon) != Some(&':') {
            return fail("expected \": \" after a key in a flow mapping", Some(no));
        }
        return Ok((check_key(value, no)?, colon));
    }
    if c == '[' || c == '{' {
        return fail(
            "complex keys (flow collections as keys) are not supported",
            Some(no),
        );
    }
    assert_flow_plain_start(text, i, no)?;
    let end = scan_flow_plain(text, i);
    let raw = text_of(&text[i..end]);
    let raw = trim_white_end(&raw);
    if raw.is_empty()
        || text.get(end) != Some(&':')
        || !matches!(text.get(end + 1), Some(' ' | '\t'))
    {
        return fail("expected \"key: value\" in a flow mapping", Some(no));
    }
    if !resolve_plain(raw, no)?.is_string() {
        return fail(
            &format!("key \"{raw}\" must be a string; quote it"),
            Some(no),
        );
    }
    Ok((check_key(raw.to_string(), no)?, end))
}

fn assert_flow_plain_start(text: &[char], i: usize, no: usize) -> Result<(), String> {
    let c = text[i];
    let next = text.get(i + 1).copied().unwrap_or(' ');
    if "&*!".contains(c) {
        return fail("anchors, aliases and tags are not supported", Some(no));
    }
    if "|>%@`#".contains(c) || ("-?:".contains(c) && FLOW_SEPARATORS.contains(next)) {
        return fail(
            &format!("\"{c}\" cannot start a plain value in a flow collection; quote it"),
            Some(no),
        );
    }
    Ok(())
}

fn scan_flow_plain(text: &[char], i: usize) -> usize {
    let mut end = i;
    while let Some(&c) = text.get(end) {
        if ",[]{}".contains(c) {
            break;
        }
        if c == '#' && end > 0 && matches!(text[end - 1], ' ' | '\t') {
            break;
        }
        let next = text.get(end + 1).copied().unwrap_or(' ');
        if c == ':' && FLOW_SEPARATORS.contains(next) {
            break;
        }
        end += 1;
    }
    end
}

fn read_flow_value(
    text: &[char],
    start: usize,
    no: usize,
    depth: usize,
) -> Result<(Value, usize), String> {
    let i = skip_spaces(text, start);
    let Some(&c) = text.get(i) else {
        return fail(UNCLOSED_FLOW, Some(no));
    };
    if c == '[' || c == '{' {
        return read_flow(text, i, no, depth + 1);
    }
    if c == '"' || c == '\'' {
        let (value, end) = read_quoted(&text[i..], no)?;
        return Ok((Value::String(value), i + end));
    }
    assert_flow_plain_start(text, i, no)?;
    let end = scan_flow_plain(text, i);
    if text.get(end) == Some(&':') {
        return fail(
            "mappings inside flow collections are not supported; quote the value",
            Some(no),
        );
    }
    let raw = text_of(&text[i..end]);
    let raw = trim_white_end(&raw);
    if raw.is_empty() {
        return fail("empty value in a flow collection", Some(no));
    }
    Ok((resolve_plain(raw, no)?, end))
}

fn fold_block(contents: &[String], folded: bool, chomping: &str) -> String {
    let mut result = String::new();
    let mut empty_lines = 0;
    let mut did_read = false;
    let mut at_more_indented = false;
    for content in contents {
        if content.is_empty() {
            empty_lines += 1;
            continue;
        }
        let breaks = if did_read {
            1 + empty_lines
        } else {
            empty_lines
        };
        if folded {
            if content.starts_with(' ') || content.starts_with('\t') {
                at_more_indented = true;
                result.push_str(&"\n".repeat(breaks));
            } else if at_more_indented {
                at_more_indented = false;
                result.push_str(&"\n".repeat(empty_lines + 1));
            } else if empty_lines == 0 {
                if did_read {
                    result.push(' ');
                }
            } else {
                result.push_str(&"\n".repeat(empty_lines));
            }
        } else {
            result.push_str(&"\n".repeat(breaks));
        }
        result.push_str(content);
        did_read = true;
        empty_lines = 0;
    }
    if chomping == "+" {
        result.push_str(&"\n".repeat(if did_read {
            1 + empty_lines
        } else {
            empty_lines
        }));
    } else if chomping.is_empty() && did_read {
        result.push('\n');
    }
    result
}

/// Field-level differences between an entry's frontmatter and the one parsed from its
/// `SKILL.md`: every key both ways, objects in any key order, arrays in order, numbers by value,
/// no coercion.
pub fn frontmatter_differences(entry: &Value, parsed: &Value, path: &str) -> Vec<String> {
    let label = if path.is_empty() {
        "(frontmatter)"
    } else {
        path
    };
    match (entry, parsed) {
        (Value::Array(a), Value::Array(b)) => {
            if a.len() != b.len() {
                return vec![format!(
                    "{label}: the entry has {} items, SKILL.md has {}",
                    a.len(),
                    b.len()
                )];
            }
            a.iter()
                .zip(b)
                .enumerate()
                .flat_map(|(i, (x, y))| frontmatter_differences(x, y, &format!("{path}[{i}]")))
                .collect()
        }
        (Value::Object(a), Value::Object(b)) => {
            let mut keys: Vec<&String> = a.keys().chain(b.keys()).collect();
            keys.sort();
            keys.dedup();
            keys.into_iter()
                .flat_map(|k| {
                    frontmatter_differences(
                        a.get(k).unwrap_or(&Value::Null),
                        b.get(k).unwrap_or(&Value::Null),
                        &if path.is_empty() {
                            k.clone()
                        } else {
                            format!("{path}.{k}")
                        },
                    )
                })
                .collect()
        }
        _ => {
            let same = match (entry.as_f64(), parsed.as_f64()) {
                (Some(x), Some(y)) => x == y,
                _ => entry == parsed,
            };
            let show = |v: &Value| {
                if v.is_null() {
                    "nothing".to_string()
                } else {
                    v.to_string()
                }
            };
            if same {
                vec![]
            } else {
                vec![format!(
                    "{label}: the entry has {}, SKILL.md has {}",
                    show(entry),
                    show(parsed)
                )]
            }
        }
    }
}
