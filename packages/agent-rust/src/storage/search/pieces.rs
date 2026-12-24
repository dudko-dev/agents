//! A text cut into the pieces the index ranks: by Markdown headings and paragraphs, each with its
//! line range, so a hit names the lines to read next (`fixtures/search/chunks.json`).

use std::sync::LazyLock;

use regex::{Captures, Regex};

use crate::util::{len16, take16};

/// A piece is closed at a blank line once it holds this many UTF-16 units...
pub(super) const TARGET_UNITS: usize = 1_200;
/// ...and never grows past this; a longer line is cut into pieces.
pub(super) const MAX_UNITS: usize = 2_000;
const HEADING_UNITS: usize = 200;

/// One piece of a file or a message.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Piece {
    /// The first and last line of the piece in the text (1-based, inclusive).
    pub from: u32,
    pub to: u32,
    /// The Markdown heading the piece is under (empty when none; a CSV's header row).
    pub heading: String,
    /// The piece's lines, as they are in the text.
    pub text: String,
}

/// What kind of text a file is.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum TextFormat {
    #[default]
    Text,
    Markdown,
    /// The first row is the heading of every piece (TSV too).
    Csv,
    /// Markup is removed line for line, so the line numbers stay the file's.
    Html,
    Json,
}

// JavaScript's `.` stops at these; its white space differs from Unicode's by two characters.
static HEADING: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^ {0,3}#{1,6}[ \t]+([^\n\r\x{2028}\x{2029}]+?)[ \t#]*$").unwrap()
});
static FENCE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^ {0,3}(`{3,}|~{3,})").unwrap());
static COMMENT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)<!--.*?(?:-->|\z)").unwrap());
// One alternative per element (no back reference), its name in either case, ASCII only.
static RAW_ELEMENT: LazyLock<Regex> = LazyLock::new(|| {
    let elements = ["script", "style", "template", "noscript"]
        .map(|name| format!(r"<(?i-u:{name})(?-u:\b)[^>]*>.*?(?:</(?i-u:{name})\s*>|\z)"));
    Regex::new(&format!("(?s){}", elements.join("|"))).unwrap()
});
static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]*>?").unwrap());
static ENTITY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z]{2,8});").unwrap());

fn is_space(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

/// A heading's text as a title: markup and runs of white space gone, cut.
fn heading_text(raw: &str) -> String {
    let bare: String = raw
        .chars()
        .filter(|c| !matches!(c, '*' | '_' | '`' | '[' | ']' | '<' | '>'))
        .collect();
    let title = bare
        .split(is_space)
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    take16(&title, HEADING_UNITS).to_string()
}

/// The pieces being collected.
struct Cutter<'a> {
    out: Vec<Piece>,
    heading: String,
    lines: Vec<&'a str>,
    from: u32,
    size: usize,
    /// The piece holds text, not headings alone.
    body: bool,
}

impl<'a> Cutter<'a> {
    fn flush(&mut self) {
        if self.lines.iter().any(|line| !line.chars().all(is_space)) {
            self.out.push(Piece {
                from: self.from,
                to: self.from + self.lines.len() as u32 - 1,
                heading: self.heading.clone(),
                text: self.lines.join("\n"),
            });
        }
        self.lines.clear();
        self.size = 0;
        self.body = false;
    }

    fn add(&mut self, line: &'a str, n: u32) {
        if self.lines.is_empty() {
            self.from = n;
        }
        self.lines.push(line);
        self.size += len16(line) + 1;
    }
}

/// A line longer than a piece, cut in places of [`MAX_UNITS`] (a character is never split).
fn long_line(line: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let (mut start, mut units, mut end) = (0, 0, MAX_UNITS);
    for (i, c) in line.char_indices() {
        if units >= end {
            out.push(&line[start..i]);
            start = i;
            end += MAX_UNITS;
        }
        units += c.len_utf16();
    }
    out.push(&line[start..]);
    out
}

/// The lines of a text in pieces. In Markdown a heading (outside a code fence) starts a piece
/// and names those under it.
fn cut_lines<'a>(
    lines: impl Iterator<Item = &'a str>,
    markdown: bool,
    heading: &str,
) -> Vec<Piece> {
    let mut cutter = Cutter {
        out: Vec::new(),
        heading: heading.to_string(),
        lines: Vec::new(),
        from: 0,
        size: 0,
        body: false,
    };
    let mut fence: Option<char> = None;
    for (i, raw) in lines.enumerate() {
        let n = i as u32 + 1;
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        if markdown {
            let mark = FENCE.captures(line).and_then(|f| f[1].chars().next());
            if let Some(mark) = mark {
                fence = match fence {
                    None => Some(mark),
                    Some(open) if open == mark => None,
                    other => other,
                };
            } else if fence.is_none()
                && let Some(found) = HEADING.captures(line)
            {
                // Headings in a row stay together, with the text under the last.
                if cutter.body {
                    cutter.flush();
                }
                cutter.heading = heading_text(&found[1]);
                cutter.add(line, n);
                continue;
            }
        }
        if line.chars().all(is_space) {
            if cutter.size >= TARGET_UNITS {
                cutter.flush();
            } else if !cutter.lines.is_empty() {
                cutter.add(line, n);
            }
            continue;
        }
        let units = len16(line);
        if units > MAX_UNITS {
            cutter.flush();
            for part in long_line(line) {
                cutter.out.push(Piece {
                    from: n,
                    to: n,
                    heading: cutter.heading.clone(),
                    text: part.to_string(),
                });
            }
            continue;
        }
        if cutter.size + units + 1 > MAX_UNITS {
            cutter.flush();
        }
        cutter.add(line, n);
        cutter.body = true;
    }
    cutter.flush();
    let mut out = cutter.out;
    out.iter_mut().for_each(drop_blank_end);
    out
}

/// A blank line kept at the end of a piece says nothing: its range ends at the last text.
fn drop_blank_end(piece: &mut Piece) {
    let text = piece.text.trim_end_matches(is_space).len();
    let Some(newline) = piece.text[text..].find('\n') else {
        return;
    };
    piece.text.truncate(text + newline);
    piece.to = piece.from + piece.text.split('\n').count() as u32 - 1;
}

/// What a run of markup leaves: its line breaks only, so the lines stay where they are.
fn breaks_of(markup: &str) -> String {
    markup.chars().filter(|c| *c == '\n').collect()
}

/// One entity as its character; a number out of range or an unknown name, as it was.
fn entity(found: &Captures<'_>) -> String {
    let (whole, body) = (&found[0], &found[1]);
    let decoded = match body.strip_prefix('#') {
        Some(number) => match number.strip_prefix(['x', 'X']) {
            Some(hex) => u32::from_str_radix(hex, 16).ok(),
            None => number.parse().ok(),
        }
        .filter(|code| *code > 0)
        .and_then(char::from_u32),
        None => match body.to_ascii_lowercase().as_str() {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "nbsp" => Some(' '),
            _ => None,
        },
    };
    decoded.map_or_else(|| whole.to_string(), String::from)
}

/// The text of an HTML file, line for line: tags, comments, scripts and styles leave only the
/// line breaks they held, entities are decoded; nothing is parsed as a document.
fn html_text(html: &str) -> String {
    let text = COMMENT.replace_all(html, |m: &Captures<'_>| breaks_of(&m[0]));
    let text = RAW_ELEMENT.replace_all(&text, |m: &Captures<'_>| breaks_of(&m[0]));
    let text = TAG.replace_all(&text, |m: &Captures<'_>| {
        if m[0].contains('\n') {
            breaks_of(&m[0])
        } else {
            " ".to_string()
        }
    });
    ENTITY.replace_all(&text, entity).into_owned()
}

/// The pieces of a file's text, by what kind of text it is.
pub fn cut_file(text: &str, format: TextFormat) -> Vec<Piece> {
    match format {
        TextFormat::Html => cut_lines(html_text(text).split('\n'), false, ""),
        TextFormat::Csv => {
            let first = text.split('\n').next().unwrap_or_default();
            let header = take16(first.strip_suffix('\r').unwrap_or(first), HEADING_UNITS);
            cut_lines(text.split('\n'), false, header)
        }
        TextFormat::Markdown => cut_lines(text.split('\n'), true, ""),
        TextFormat::Text | TextFormat::Json => cut_lines(text.split('\n'), false, ""),
    }
}

/// The pieces of a chat's message: cut like a Markdown text (answers are Markdown).
pub fn cut_message(text: &str) -> Vec<Piece> {
    cut_lines(text.split('\n'), true, "")
}
