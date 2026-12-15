//! The directories of a skill and the snapshot of a generated one (the cores' `mcp-skills.ts`,
//! its "a directory of a skill" and "a generated skill: its snapshot" parts), pure.
//!
//! A skill's instructions often name a directory ("pick a template from templates/"). The entry
//! a skill was loaded with lists all its files, so a directory is listed from that entry alone -
//! for every kind of skill. For an MCP skill whose server declared `directoryRead`, the server's
//! live view (`resources/directory/read`) is asked too, ONLY to tell whether the skill changed
//! on the server since: what the server lists beyond the entry is counted and never named, and
//! what the entry holds and the server no longer lists is marked.
//!
//! A server that generates a skill (`"resources": "dynamic"`) publishes no digests. On a server
//! the host trusts with them (`skills: { dynamic: true }`), the agent makes its OWN entry: when
//! such a skill would enter the context - before anyone is asked - it reads all of it once
//! (walking its directories where the server serves them), counts the specification's limits on
//! what it read, computes each file's size and sha256 itself and holds that copy in memory. The
//! copy's manifest ([`mcp_skill_snapshot_entry`]) is the skill's held entry from then on: the
//! consent binds to its digests, and the model is given that copy only.

use crate::mcp::skills::{
    MCP_SKILL_FILES_SHOWN_MAX, MCP_SKILL_MAX_RESOURCES, MCP_SKILL_MAX_TOTAL_BYTES,
};
use regex::Regex;
use serde::Serialize;
use serde_json::{Map, Value, json};
use std::collections::HashSet;
use std::sync::{LazyLock, Mutex};
use url::Url;

static SCHEME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^[a-z][a-z0-9+.-]*:").unwrap());

/// The most entries of one `resources/directory/read` answer looked at: the specification's 512
/// files per skill, and room for the directories among them.
pub const MCP_SKILL_DIRECTORY_ENTRIES_MAX: usize = MCP_SKILL_MAX_RESOURCES + 128;
/// The MIME type of a directory resource.
pub const MCP_SKILL_DIRECTORY_MIME_TYPE: &str = "inode/directory";

fn one_line(raw: &str) -> String {
    crate::mcp::skills::clean_one_line(raw)
}

/// The directory of a skill that `requested` names, as `read_skill_file` takes it: `""` for the
/// skill's root (`""`, `.`, `./`, `/`), else its path inside the skill without a leading `./` or
/// a trailing `/`. Never a URI or a scheme, an absolute path, a `.`, `..` or empty segment, a
/// query, a fragment or a backslash.
pub fn skill_directory_ref(requested: &str) -> Result<String, String> {
    let raw = requested.trim();
    if matches!(raw, "" | "." | "./" | "/") {
        return Ok(String::new());
    }
    let refused = || {
        format!(
            "\"{}\" is not a directory inside the skill",
            one_line(requested)
        )
    };
    if SCHEME.is_match(raw) || raw.starts_with('/') || raw.contains(['?', '#', '\\']) {
        return Err(refused());
    }
    let dir = match raw.strip_prefix("./") {
        Some(rest) => rest.trim_start_matches('/'),
        None => raw,
    }
    .trim_end_matches('/');
    if dir.is_empty() {
        return Ok(String::new());
    }
    if dir
        .split('/')
        .any(|s| s.is_empty() || s == "." || s == "..")
    {
        return Err(refused());
    }
    Ok(dir.to_string())
}

fn is_plain_path(path: &str) -> bool {
    path.split('/')
        .all(|s| !s.is_empty() && s != "." && s != "..")
}

/// The direct children of a directory of a skill: its files and its subdirectories, each by its
/// path inside the skill, sorted.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SkillDirectoryChildren {
    pub files: Vec<String>,
    pub directories: Vec<String>,
}

/// The direct children of the directory `dir` ([`skill_directory_ref`]) among a skill's file
/// paths, or `None` when `dir` is no directory of the skill (no file under it; the root always
/// is one). Not recursive.
pub fn skill_directory_children(paths: &[String], dir: &str) -> Option<SkillDirectoryChildren> {
    let prefix = if dir.is_empty() {
        String::new()
    } else {
        format!("{dir}/")
    };
    let mut files = std::collections::BTreeSet::new();
    let mut directories = std::collections::BTreeSet::new();
    for path in paths {
        if !is_plain_path(path) || !path.starts_with(&prefix) {
            continue;
        }
        let rest = &path[prefix.len()..];
        match rest.find('/') {
            None => {
                files.insert(path.clone());
            }
            Some(cut) => {
                directories.insert(format!("{prefix}{}", &rest[..cut]));
            }
        }
    }
    if !dir.is_empty() && files.is_empty() && directories.is_empty() {
        return None;
    }
    Some(SkillDirectoryChildren {
        files: files.into_iter().collect(),
        directories: directories.into_iter().collect(),
    })
}

/// The directory of a skill that `requested` names among its file paths, with its direct
/// children, or `None` when it names none.
pub fn skill_directory_of(
    paths: &[String],
    requested: &str,
) -> Option<(String, SkillDirectoryChildren)> {
    let dir = skill_directory_ref(requested).ok()?;
    let children = skill_directory_children(paths, &dir)?;
    Some((dir, children))
}

/// What `read_skill_file` names in a loaded MCP skill.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum McpSkillPathTarget {
    /// A file its entry lists, by its path inside the skill.
    File(String),
    /// A directory of it, with its direct children.
    Directory {
        dir: String,
        children: SkillDirectoryChildren,
    },
}

/// What `read_skill_file` names in a loaded MCP skill whose entry lists `files`: a file it lists
/// - a file always wins - else a directory of it, else the file rule's refusal.
pub fn resolve_mcp_skill_path(
    files: &[String],
    requested: &str,
) -> Result<McpSkillPathTarget, String> {
    match crate::mcp::skills::resolve_mcp_skill_file(files, requested) {
        Ok(path) => Ok(McpSkillPathTarget::File(path)),
        Err(refused) => match skill_directory_of(files, requested) {
            Some((dir, children)) => Ok(McpSkillPathTarget::Directory { dir, children }),
            None => Err(refused),
        },
    }
}

/// What a server's live view of a directory says against the entry a skill was loaded with: a
/// count and paths of that entry - nothing of the server's own listing.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct McpSkillDirectoryDrift {
    /// Children the server lists that the entry does not hold: counted, never named.
    pub extra: usize,
    /// Children the entry holds (paths inside the skill) that the server does not list, sorted.
    pub not_served: Vec<String>,
    /// The server listed more than [`MCP_SKILL_DIRECTORY_ENTRIES_MAX`] entries: only those were
    /// looked at - `extra` is at least what it says, and `not_served` is left empty (unknown).
    pub truncated: bool,
}

/// A URI as the WHATWG parser writes it, without its fragment; `None` when it does not parse.
pub(crate) fn canonical_uri_of(uri: &str) -> Option<String> {
    let mut url = Url::parse(uri).ok()?;
    url.set_fragment(None);
    Some(url.to_string())
}

fn hex(b: u8) -> Option<u8> {
    (b as char).to_digit(16).map(|d| d as u8)
}

/// A path segment, its percent escapes decoded - every valid UTF-8 run, an escape that is not
/// one kept as it is - so that the ways of writing one name compare equal.
pub(crate) fn decoded_segment(segment: &str) -> String {
    let bytes = segment.as_bytes();
    let mut out = String::new();
    let mut i = 0;
    while i < bytes.len() {
        // A run of `%XX` escapes.
        let mut run: Vec<u8> = vec![];
        let start = i;
        while i + 2 < bytes.len() && bytes[i] == b'%' {
            match (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                (Some(h), Some(l)) => {
                    run.push(h * 16 + l);
                    i += 3;
                }
                _ => break,
            }
        }
        if run.is_empty() {
            let ch = segment[i..].chars().next().expect("in bounds");
            out.push(ch);
            i += ch.len_utf8();
            continue;
        }
        let mut at = 0;
        while at < run.len() {
            let lead = run[at];
            let width = if lead >= 0xf0 {
                4
            } else if lead >= 0xe0 {
                3
            } else if lead >= 0xc0 {
                2
            } else {
                1
            };
            match run
                .get(at..at + width)
                .and_then(|b| std::str::from_utf8(b).ok())
            {
                Some(s) => {
                    out.push_str(s);
                    at += width;
                }
                None => {
                    out.push_str(&segment[start + at * 3..start + at * 3 + 3]);
                    at += 1;
                }
            }
        }
    }
    out
}

fn is_plain_name(name: &str) -> bool {
    !name.is_empty() && name != "." && name != ".." && !name.contains('/') && !name.contains('\0')
}

/// The server's live view of a directory of a skill (`resources/directory/read`) against the
/// entry the skill was loaded with. `manifest`: every file of that entry by its path inside the
/// skill, `SKILL.md` included; `dir`: the directory; `root`: the skill's root directory URI;
/// `live`: what the server answered. Only a live entry whose `uri` names a DIRECT child of that
/// directory counts; names are compared with their escapes decoded. At most
/// [`MCP_SKILL_DIRECTORY_ENTRIES_MAX`] live entries are looked at.
pub fn compare_mcp_skill_directory(
    manifest: &[String],
    dir: &str,
    root: &str,
    live: &[Value],
) -> McpSkillDirectoryDrift {
    let own = skill_directory_children(manifest, dir).unwrap_or_default();
    let Some(root) = canonical_uri_of(root) else {
        return McpSkillDirectoryDrift::default();
    };
    let at: Vec<String> = if dir.is_empty() {
        vec![]
    } else {
        dir.split('/').map(decoded_segment).collect()
    };
    let name_of = |path: &str| decoded_segment(&path[path.rfind('/').map_or(0, |i| i + 1)..]);
    let own_files: std::collections::HashMap<String, String> =
        own.files.iter().map(|p| (name_of(p), p.clone())).collect();
    let own_directories: std::collections::HashMap<String, String> = own
        .directories
        .iter()
        .map(|p| (name_of(p), p.clone()))
        .collect();
    let truncated = live.len() > MCP_SKILL_DIRECTORY_ENTRIES_MAX;
    let mut seen: HashSet<String> = HashSet::new();
    let mut extra: HashSet<String> = HashSet::new();
    for item in live.iter().take(MCP_SKILL_DIRECTORY_ENTRIES_MAX) {
        let Some(uri) = item
            .get("uri")
            .and_then(Value::as_str)
            .and_then(canonical_uri_of)
        else {
            continue;
        };
        let Some(rest) = uri.strip_prefix(&format!("{root}/")) else {
            continue;
        };
        if uri.contains('?') {
            continue;
        }
        let segments: Vec<String> = rest.split('/').map(decoded_segment).collect();
        if segments.len() != at.len() + 1 || !segments.iter().all(|s| is_plain_name(s)) {
            continue;
        }
        if at.iter().zip(&segments).any(|(a, s)| a != s) {
            continue;
        }
        let name = segments.last().expect("one at least").clone();
        let kind = match item.get("mimeType").and_then(Value::as_str) {
            None => "any",
            Some(MCP_SKILL_DIRECTORY_MIME_TYPE) => "directory",
            Some(_) => "file",
        };
        let file = (kind != "directory")
            .then(|| own_files.get(&name))
            .flatten();
        let directory = (kind != "file")
            .then(|| own_directories.get(&name))
            .flatten();
        if let Some(f) = file {
            seen.insert(f.clone());
        }
        if let Some(d) = directory {
            seen.insert(d.clone());
        }
        if file.is_none() && directory.is_none() {
            extra.insert(format!("{kind} {name}"));
        }
    }
    let mut not_served: Vec<String> = if truncated {
        vec![]
    } else {
        own.directories
            .iter()
            .chain(&own.files)
            .filter(|p| !seen.contains(*p))
            .cloned()
            .collect()
    };
    not_served.sort();
    McpSkillDirectoryDrift {
        extra: extra.len(),
        not_served,
        truncated,
    }
}

/// The fixed sentence a directory listing of an MCP skill carries when the server's live view
/// disagrees with the entry the skill was loaded with: counts only, nothing the server wrote.
pub fn mcp_skill_directory_note(
    extra: usize,
    not_served: usize,
    truncated: bool,
) -> Option<String> {
    let mut parts: Vec<String> = vec![];
    if extra > 0 {
        parts.push(format!(
            "The server now lists {}{extra} more item(s) here than the approved entry of this skill: the skill changed on the server. They are not shown and cannot be read under the current approval.",
            if truncated { "at least " } else { "" }
        ));
    }
    if not_served > 0 {
        parts.push(format!(
            "{not_served} item(s) listed here (notServed) are no longer listed by the server: a read of them will fail - the skill changed on the server."
        ));
    }
    if parts.is_empty() {
        return None;
    }
    Some(format!(
        "{} The skill is read again, and asked about again, when the server's skills are refreshed.",
        parts.join(" ")
    ))
}

/// What `read_skill_file` answers for a directory of a skill.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillDirectoryListing {
    /// The skill's name in the catalog.
    pub name: String,
    /// The directory: `.` for the skill's root, else its path inside the skill.
    pub directory: String,
    pub files: Vec<String>,
    pub directories: Vec<String>,
    /// How many more it holds than the two lists show.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub more: Option<usize>,
    /// Shown above, but no longer listed by the skill's MCP server: a read of them will fail.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub not_served: Option<Vec<String>>,
    /// The skill changed on its MCP server since it was loaded.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// A directory listing for the model: its subdirectories first, then its files, together at
/// most [`MCP_SKILL_FILES_SHOWN_MAX`] (`more` counts the rest). With `drift`, `not_served` names
/// those shown that the server no longer lists, and `note` says the skill changed.
pub fn skill_directory_listing(
    name: &str,
    dir: &str,
    children: &SkillDirectoryChildren,
    drift: Option<&McpSkillDirectoryDrift>,
) -> SkillDirectoryListing {
    let directories: Vec<String> = children
        .directories
        .iter()
        .take(MCP_SKILL_FILES_SHOWN_MAX)
        .cloned()
        .collect();
    let files: Vec<String> = children
        .files
        .iter()
        .take(MCP_SKILL_FILES_SHOWN_MAX - directories.len())
        .cloned()
        .collect();
    let more = children.files.len() + children.directories.len() - files.len() - directories.len();
    let shown: HashSet<&String> = directories.iter().chain(&files).collect();
    let not_served: Vec<String> = drift
        .map(|d| {
            d.not_served
                .iter()
                .filter(|p| shown.contains(p))
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    let note = drift.and_then(|d| mcp_skill_directory_note(d.extra, not_served.len(), d.truncated));
    SkillDirectoryListing {
        name: name.to_string(),
        directory: if dir.is_empty() {
            ".".into()
        } else {
            dir.into()
        },
        files,
        directories,
        more: (more > 0).then_some(more),
        not_served: (!not_served.is_empty()).then_some(not_served),
        note,
    }
}

/// What `load_skill` lists of a host's skill or a lesson: every file path while there are at
/// most [`MCP_SKILL_FILES_SHOWN_MAX`]; past that, its top level and a note that says so.
pub fn loaded_skill_files(paths: &[String]) -> Value {
    if paths.len() <= MCP_SKILL_FILES_SHOWN_MAX {
        return json!({"files": paths});
    }
    let top = skill_directory_listing(
        "",
        "",
        &skill_directory_children(paths, "").unwrap_or_default(),
        None,
    );
    let mut out = Map::new();
    out.insert("files".into(), json!(top.files));
    out.insert("directories".into(), json!(top.directories));
    if let Some(more) = top.more {
        out.insert("more".into(), json!(more));
    }
    out.insert(
        "note".into(),
        json!(format!(
            "{} files: only the top level is listed - read_skill_file with a directory lists its files",
            paths.len()
        )),
    );
    Value::Object(out)
}

// ── a generated skill: its snapshot ──

/// The most directories one snapshot reads (the skill's root included).
pub const MCP_SKILL_SNAPSHOT_MAX_DIRECTORIES: usize = 64;
/// The deepest directory of a skill a snapshot reads: its root is 0, `templates` 1, ...
pub const MCP_SKILL_SNAPSHOT_MAX_DEPTH: usize = 8;
/// The most bytes the snapshots of one agent hold in memory together.
pub const MCP_SKILL_SNAPSHOTS_MAX_BYTES: u64 = 64 * 1024 * 1024;

/// What the snapshots of one agent hold in memory, in bytes.
#[derive(Debug, Default)]
pub struct McpSkillSnapshotMemory {
    used: Mutex<u64>,
}

impl McpSkillSnapshotMemory {
    pub fn used(&self) -> u64 {
        *self.used.lock().unwrap()
    }

    /// Hold `bytes` more, unless that passes a bound (then why not, and nothing is held).
    pub fn hold(&self, bytes: u64) -> Result<u64, String> {
        let mut used = self.used.lock().unwrap();
        if let Some(refused) = mcp_skill_snapshot_bytes_refusal(bytes, *used) {
            return Err(refused);
        }
        *used += bytes;
        Ok(*used)
    }

    /// Give `bytes` back (a snapshot the agent dropped).
    pub fn release(&self, bytes: u64) {
        let mut used = self.used.lock().unwrap();
        *used = used.saturating_sub(bytes);
    }
}

/// Why a snapshot that has read `bytes` so far stops - over the specification's
/// [`MCP_SKILL_MAX_TOTAL_BYTES`] for one skill, or over what the agent may hold with the `held`
/// bytes its other snapshots take - or `None`.
pub fn mcp_skill_snapshot_bytes_refusal(bytes: u64, held: u64) -> Option<String> {
    if bytes > MCP_SKILL_MAX_TOTAL_BYTES {
        return Some(format!(
            "its files take more than {MCP_SKILL_MAX_TOTAL_BYTES} bytes (the limit for one skill)"
        ));
    }
    if held + bytes > MCP_SKILL_SNAPSHOTS_MAX_BYTES {
        return Some(format!(
            "the copies of generated skills this agent holds would pass {MCP_SKILL_SNAPSHOTS_MAX_BYTES} bytes ({held} held, {bytes} read of this one)"
        ));
    }
    None
}

/// A directory a walk is still to read: its path inside the skill (`""`: the root), its depth.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpSkillWalkAt {
    pub path: String,
    pub depth: usize,
    pub uri: String,
}

/// One snapshot's walk of a generated skill's directories.
#[derive(Debug, Clone)]
pub struct McpSkillWalk {
    /// The skill's root directory URI, as the WHATWG parser writes it (no trailing slash).
    pub root: String,
    pending: std::collections::VecDeque<(String, usize)>,
    directories: HashSet<String>,
    /// The files found, in the order found, by their path inside the skill as the server wrote it.
    pub files: Vec<String>,
    seen: HashSet<String>,
}

/// The walk of the skill whose `SKILL.md` is at `skill_uri`; `None` when it does not parse.
pub fn start_mcp_skill_walk(skill_uri: &str) -> Option<McpSkillWalk> {
    let root = canonical_uri_of(skill_uri.strip_suffix("/SKILL.md")?)?;
    if root.contains('?') {
        return None;
    }
    Some(McpSkillWalk {
        root,
        pending: [(String::new(), 0)].into(),
        directories: [String::new()].into(),
        files: vec![],
        seen: ["SKILL.md".to_string()].into(),
    })
}

impl McpSkillWalk {
    /// The next directory to read, or `None` when the walk is done.
    pub fn next_directory(&mut self) -> Option<McpSkillWalkAt> {
        let (path, depth) = self.pending.pop_front()?;
        let uri = if path.is_empty() {
            self.root.clone()
        } else {
            format!("{}/{path}", self.root)
        };
        Some(McpSkillWalkAt { path, depth, uri })
    }

    /// Take what a server listed for the directory `at` into the walk, or say why the skill is
    /// declined. Only a DIRECT child of that directory counts; a child marked `inode/directory`
    /// is a directory to read (at most [`MCP_SKILL_SNAPSHOT_MAX_DIRECTORIES`], none deeper than
    /// [`MCP_SKILL_SNAPSHOT_MAX_DEPTH`]), anything else a file (at most
    /// [`MCP_SKILL_MAX_RESOURCES`], `SKILL.md` included). Nothing is taken twice.
    pub fn take_listing(&mut self, at: &McpSkillWalkAt, live: &[Value]) -> Option<String> {
        let parent: Vec<String> = if at.path.is_empty() {
            vec![]
        } else {
            at.path.split('/').map(decoded_segment).collect()
        };
        for item in live {
            let Some(uri) = item
                .get("uri")
                .and_then(Value::as_str)
                .and_then(canonical_uri_of)
            else {
                continue;
            };
            if uri.contains('?') {
                continue;
            }
            let Some(path) = uri.strip_prefix(&format!("{}/", self.root)) else {
                continue;
            };
            if path.contains('\\') {
                continue;
            }
            let segments: Vec<String> = path.split('/').map(decoded_segment).collect();
            if segments.len() != parent.len() + 1 || !segments.iter().all(|s| is_plain_name(s)) {
                continue;
            }
            if parent.iter().zip(&segments).any(|(a, s)| a != s) {
                continue;
            }
            let key = segments.join("/");
            if self.directories.contains(&key) || self.seen.contains(&key) {
                continue;
            }
            if item.get("mimeType").and_then(Value::as_str) == Some(MCP_SKILL_DIRECTORY_MIME_TYPE) {
                if at.depth + 1 > MCP_SKILL_SNAPSHOT_MAX_DEPTH {
                    return Some(format!(
                        "its directories go deeper than {MCP_SKILL_SNAPSHOT_MAX_DEPTH} levels ({})",
                        crate::mcp::skills::shown_skill_uri(&uri)
                    ));
                }
                if self.directories.len() + 1 > MCP_SKILL_SNAPSHOT_MAX_DIRECTORIES {
                    return Some(format!(
                        "it has more than {MCP_SKILL_SNAPSHOT_MAX_DIRECTORIES} directories to read"
                    ));
                }
                self.directories.insert(key);
                self.pending.push_back((path.to_string(), at.depth + 1));
                continue;
            }
            if self.files.len() + 2 > MCP_SKILL_MAX_RESOURCES {
                return Some(format!(
                    "it holds more than {MCP_SKILL_MAX_RESOURCES} files (SKILL.md included; the limit)"
                ));
            }
            self.seen.insert(key);
            self.files.push(path.to_string());
        }
        None
    }
}

/// A snapshot's manifest: the entry of the copy the agent read - the skill's `uri` and
/// `frontmatter`, and `resources` with the size and sha256 the AGENT computed of each file it
/// read (`SKILL.md` first). It passes the rules of a listed entry, and it is the skill's held
/// entry: what a consent binds to, what a person is shown and what a file is read from.
pub fn mcp_skill_snapshot_entry(
    entry: &Map<String, Value>,
    files: &[(String, u64, String)],
) -> Map<String, Value> {
    let mut out = Map::new();
    out.insert(
        "uri".into(),
        entry.get("uri").cloned().unwrap_or(Value::Null),
    );
    out.insert(
        "frontmatter".into(),
        entry.get("frontmatter").cloned().unwrap_or(Value::Null),
    );
    out.insert(
        "resources".into(),
        Value::Array(
            files
                .iter()
                .map(|(uri, size, digest)| json!({"uri": uri, "size": size, "digest": digest}))
                .collect(),
        ),
    );
    out
}
