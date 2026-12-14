//! `matches`: a matcher that cannot backtrack.
//!
//! A pattern is NOT run by a regular-expression engine: it is compiled to a small program and
//! simulated over the input one character at a time, keeping the SET of positions the program
//! can be in (a Pike VM): the work is bounded by (input length) x (program size), whatever the
//! pattern. No backreferences, no lookaround, no `\p{...}`. The same subset, bounds and error
//! texts as the other cores' engines.

use std::sync::Arc;

use super::limits::PipelineLimits;
use crate::util::{len16, take16};

#[derive(Debug, Clone)]
enum Ast {
    Char(u32),
    Any,
    Set(Vec<u32>, bool),
    Assert(Assertion),
    Cat(Vec<Ast>),
    Alt(Vec<Ast>),
    Rep(Box<Ast>, u32, Option<u32>),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Assertion {
    Start,
    End,
    Word,
    NotWord,
}

#[derive(Debug, Clone)]
enum Inst {
    Char(u32),
    Any,
    Set(Vec<u32>, bool),
    Assert(Assertion),
    Split(usize, usize),
    Jmp(usize),
    Match,
}

const DIGIT: [u32; 2] = [0x30, 0x39];
const WORD: [u32; 8] = [0x30, 0x39, 0x41, 0x5a, 0x5f, 0x5f, 0x61, 0x7a];
const SPACE: [u32; 20] = [
    0x09, 0x0d, 0x20, 0x20, 0xa0, 0xa0, 0x1680, 0x1680, 0x2000, 0x200a, 0x2028, 0x2029, 0x202f,
    0x202f, 0x205f, 0x205f, 0x3000, 0x3000, 0xfeff, 0xfeff,
];
const MAX_CODE_POINT: u32 = 0x10ffff;
const MAX_REPEAT: u32 = 1000;
const ALLOWED_FLAGS: &str = "imsu";

fn in_ranges(r: &[u32], c: u32) -> bool {
    r.chunks(2).any(|p| c >= p[0] && c <= p[1])
}

fn complement(r: &[u32]) -> Vec<u32> {
    let mut pairs: Vec<(u32, u32)> = r.chunks(2).map(|p| (p[0], p[1])).collect();
    pairs.sort_by_key(|p| p.0);
    let mut out = Vec::new();
    let mut next: u32 = 0;
    for (lo, hi) in pairs {
        if lo > next {
            out.extend([next, lo - 1]);
        }
        if hi + 1 > next {
            next = hi + 1;
        }
    }
    if next <= MAX_CODE_POINT {
        out.extend([next, MAX_CODE_POINT]);
    }
    out
}

fn is_line_end(c: u32) -> bool {
    matches!(c, 0x0a | 0x0d | 0x2028 | 0x2029)
}
fn is_word_char(c: Option<u32>) -> bool {
    c.is_some_and(|c| in_ranges(&WORD, c))
}
fn is_hex(c: Option<u32>) -> bool {
    c.and_then(char::from_u32)
        .is_some_and(|c| c.is_ascii_hexdigit())
}
fn is_digit(c: Option<u32>) -> bool {
    c.is_some_and(|c| (0x30..=0x39).contains(&c))
}
fn is_ascii_letter(c: u32) -> bool {
    (0x41..=0x5a).contains(&c) || (0x61..=0x7a).contains(&c)
}

/// What is wrong with a pattern or its flags, in words.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PatternError(pub String);

impl std::fmt::Display for PatternError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

type PResult<T> = Result<T, PatternError>;

enum Escape {
    Char(u32),
    Ranges(Vec<u32>),
    Assert(Assertion),
}

struct Parser {
    src: Vec<u32>,
    i: usize,
}

impl Parser {
    fn peek(&self, offset: usize) -> Option<u32> {
        self.src.get(self.i + offset).copied()
    }
    fn is_ch(&self, ch: char, offset: usize) -> bool {
        self.peek(offset) == Some(ch as u32)
    }
    fn fail<T>(&self, message: &str) -> PResult<T> {
        Err(PatternError(format!("{message} (at {})", self.i)))
    }

    fn hex(&mut self, digits: usize) -> PResult<u32> {
        let mut value = 0u32;
        for _ in 0..digits {
            if !is_hex(self.peek(0)) {
                return self.fail("a bad hexadecimal escape");
            }
            value = value * 16 + hex_value(self.src[self.i]);
            self.i += 1;
        }
        Ok(value)
    }

    // After the backslash: one character, ranges, or an assertion.
    fn escape(&mut self, in_class: bool) -> PResult<Escape> {
        let Some(c) = self.peek(0) else {
            return self.fail("a pattern cannot end with a backslash");
        };
        self.i += 1;
        let ch = char::from_u32(c).unwrap_or('\u{fffd}');
        Ok(match ch {
            'd' => Escape::Ranges(DIGIT.to_vec()),
            'D' => Escape::Ranges(complement(&DIGIT)),
            'w' => Escape::Ranges(WORD.to_vec()),
            'W' => Escape::Ranges(complement(&WORD)),
            's' => Escape::Ranges(SPACE.to_vec()),
            'S' => Escape::Ranges(complement(&SPACE)),
            'b' => {
                if in_class {
                    Escape::Char(0x08)
                } else {
                    Escape::Assert(Assertion::Word)
                }
            }
            'B' => {
                if in_class {
                    return self.fail("\\B is not allowed in a class");
                }
                Escape::Assert(Assertion::NotWord)
            }
            'n' => Escape::Char(0x0a),
            'r' => Escape::Char(0x0d),
            't' => Escape::Char(0x09),
            'f' => Escape::Char(0x0c),
            'v' => Escape::Char(0x0b),
            '0' => {
                if is_digit(self.peek(0)) {
                    return self.fail("octal escapes are not supported");
                }
                Escape::Char(0)
            }
            'x' => Escape::Char(self.hex(2)?),
            'u' => {
                if !self.is_ch('{', 0) {
                    return Ok(Escape::Char(self.hex(4)?));
                }
                self.i += 1;
                let mut value = 0u32;
                let mut digits = 0;
                while is_hex(self.peek(0)) {
                    value = value * 16 + hex_value(self.src[self.i]);
                    self.i += 1;
                    digits += 1;
                    if value > MAX_CODE_POINT {
                        return self.fail("a code point out of range");
                    }
                }
                if digits == 0 || !self.is_ch('}', 0) {
                    return self.fail("a bad \\u{...} escape");
                }
                self.i += 1;
                Escape::Char(value)
            }
            'k' => return self.fail("backreferences are not supported"),
            'p' | 'P' => return self.fail("\\p{...} is not supported"),
            'c' => return self.fail("\\c control escapes are not supported"),
            _ => {
                if is_digit(Some(c)) {
                    return self.fail("backreferences are not supported");
                }
                if is_ascii_letter(c) {
                    return self.fail(&format!("unknown escape \\{ch}"));
                }
                Escape::Char(c)
            }
        })
    }

    fn class(&mut self) -> PResult<Ast> {
        let neg = self.is_ch('^', 0);
        if neg {
            self.i += 1;
        }
        let mut r = Vec::new();
        loop {
            let Some(c) = self.peek(0) else {
                return self.fail("an unterminated class");
            };
            if self.is_ch(']', 0) {
                self.i += 1;
                break;
            }
            self.i += 1;
            let lo = if c == '\\' as u32 {
                match self.escape(true)? {
                    Escape::Ranges(ranges) => {
                        r.extend(ranges);
                        continue;
                    }
                    Escape::Char(c) => c,
                    Escape::Assert(_) => return self.fail("a bad range in a class"),
                }
            } else {
                c
            };
            if self.is_ch('-', 0) && self.peek(1).is_some() && !self.is_ch(']', 1) {
                self.i += 1;
                let mut hi = self.src[self.i];
                self.i += 1;
                if hi == '\\' as u32 {
                    match self.escape(true)? {
                        Escape::Char(c) => hi = c,
                        _ => return self.fail("a bad range in a class"),
                    }
                }
                if hi < lo {
                    return self.fail("a range out of order in a class");
                }
                r.extend([lo, hi]);
            } else {
                r.extend([lo, lo]);
            }
        }
        Ok(Ast::Set(r, neg))
    }

    // `{n}`, `{n,}`, `{n,m}` at the cursor, or None when the brace is not a quantifier.
    fn braces(&mut self) -> PResult<Option<(u32, Option<u32>)>> {
        let mut j = self.i + 1;
        let src = &self.src;
        let number = |j: &mut usize| -> Option<u32> {
            let start = *j;
            let mut value: u32 = 0;
            while *j < src.len() && is_digit(Some(src[*j])) {
                value = value.saturating_mul(10).saturating_add(src[*j] - 0x30);
                *j += 1;
            }
            (*j > start).then_some(value)
        };
        let Some(min) = number(&mut j) else {
            return Ok(None);
        };
        let mut max = Some(min);
        if j < src.len() && src[j] == ',' as u32 {
            j += 1;
            max = number(&mut j);
        }
        if j >= src.len() || src[j] != '}' as u32 {
            return Ok(None);
        }
        self.i = j + 1;
        if max.is_some_and(|max| max < min) {
            return self.fail("a quantifier out of order");
        }
        if min > MAX_REPEAT || max.is_some_and(|max| max > MAX_REPEAT) {
            return self.fail(&format!("a repeat count above {MAX_REPEAT}"));
        }
        Ok(Some((min, max)))
    }

    fn atom(&mut self) -> PResult<Ast> {
        let c = self.src[self.i];
        self.i += 1;
        match char::from_u32(c).unwrap_or('\u{fffd}') {
            '(' => {
                if self.is_ch('?', 0) {
                    if self.is_ch(':', 1) {
                        self.i += 2;
                    } else if self.is_ch('<', 1) && !self.is_ch('=', 2) && !self.is_ch('!', 2) {
                        // A named group: the name is dropped, nothing is captured.
                        while self.peek(0).is_some() && !self.is_ch('>', 0) {
                            self.i += 1;
                        }
                        if self.peek(0).is_none() {
                            return self.fail("an unterminated group name");
                        }
                        self.i += 1;
                    } else {
                        return self.fail("lookaround is not supported");
                    }
                }
                let inner = self.alternation()?;
                if !self.is_ch(')', 0) {
                    return self.fail("an unterminated group");
                }
                self.i += 1;
                Ok(inner)
            }
            '[' => self.class(),
            '.' => Ok(Ast::Any),
            '^' => Ok(Ast::Assert(Assertion::Start)),
            '$' => Ok(Ast::Assert(Assertion::End)),
            '\\' => Ok(match self.escape(false)? {
                Escape::Assert(k) => Ast::Assert(k),
                Escape::Ranges(r) => Ast::Set(r, false),
                Escape::Char(c) => Ast::Char(c),
            }),
            '*' | '+' | '?' => self.fail("nothing to repeat"),
            '{' => {
                self.i -= 1;
                if self.braces()?.is_some() {
                    return self.fail("nothing to repeat");
                }
                self.i += 1;
                Ok(Ast::Char(c))
            }
            _ => Ok(Ast::Char(c)),
        }
    }

    fn repetition(&mut self) -> PResult<Ast> {
        let mut item = self.atom()?;
        loop {
            let mut q = if self.is_ch('*', 0) {
                Some((0, None))
            } else if self.is_ch('+', 0) {
                Some((1, None))
            } else if self.is_ch('?', 0) {
                Some((0, Some(1)))
            } else {
                None
            };
            if q.is_some() {
                self.i += 1;
            } else if self.is_ch('{', 0) {
                q = self.braces()?;
            }
            let Some((min, max)) = q else {
                return Ok(item);
            };
            if matches!(item, Ast::Assert(_)) {
                return self.fail("nothing to repeat");
            }
            // Lazy (`*?`): the same answer for a yes/no test.
            if self.is_ch('?', 0) {
                self.i += 1;
            }
            item = Ast::Rep(Box::new(item), min, max);
        }
    }

    fn sequence(&mut self) -> PResult<Ast> {
        let mut items = Vec::new();
        while self.peek(0).is_some() && !self.is_ch('|', 0) && !self.is_ch(')', 0) {
            items.push(self.repetition()?);
        }
        Ok(if items.len() == 1 {
            items.remove(0)
        } else {
            Ast::Cat(items)
        })
    }

    fn alternation(&mut self) -> PResult<Ast> {
        let mut items = vec![self.sequence()?];
        while self.is_ch('|', 0) {
            self.i += 1;
            items.push(self.sequence()?);
        }
        Ok(if items.len() == 1 {
            items.remove(0)
        } else {
            Ast::Alt(items)
        })
    }
}

fn hex_value(c: u32) -> u32 {
    char::from_u32(c).and_then(|c| c.to_digit(16)).unwrap_or(0)
}

fn parse_pattern(pattern: &str) -> PResult<Ast> {
    let mut p = Parser {
        src: pattern.chars().map(|c| c as u32).collect(),
        i: 0,
    };
    let ast = p.alternation()?;
    if p.i < p.src.len() {
        return p.fail("an unmatched )");
    }
    Ok(ast)
}

fn push(prog: &mut Vec<Inst>, inst: Inst) -> PResult<usize> {
    if prog.len() >= PipelineLimits::MAX_PATTERN_PROGRAM {
        return Err(PatternError(format!(
            "the pattern is too complex (more than {} steps once its repeats are unrolled)",
            PipelineLimits::MAX_PATTERN_PROGRAM
        )));
    }
    prog.push(inst);
    Ok(prog.len() - 1)
}

fn emit(prog: &mut Vec<Inst>, node: &Ast) -> PResult<()> {
    match node {
        Ast::Char(c) => {
            push(prog, Inst::Char(*c))?;
        }
        Ast::Any => {
            push(prog, Inst::Any)?;
        }
        Ast::Set(r, neg) => {
            push(prog, Inst::Set(r.clone(), *neg))?;
        }
        Ast::Assert(k) => {
            push(prog, Inst::Assert(*k))?;
        }
        Ast::Cat(items) => {
            for item in items {
                emit(prog, item)?;
            }
        }
        Ast::Alt(items) => {
            let mut exits = Vec::new();
            for (index, item) in items.iter().enumerate() {
                if index == items.len() - 1 {
                    emit(prog, item)?;
                    continue;
                }
                let split = push(prog, Inst::Split(0, 0))?;
                emit(prog, item)?;
                exits.push(push(prog, Inst::Jmp(0))?);
                prog[split] = Inst::Split(split + 1, prog.len());
            }
            let end = prog.len();
            for exit in exits {
                prog[exit] = Inst::Jmp(end);
            }
        }
        Ast::Rep(item, min, max) => {
            for _ in 0..*min {
                emit(prog, item)?;
            }
            let Some(max) = max else {
                let at = push(prog, Inst::Split(0, 0))?;
                emit(prog, item)?;
                push(prog, Inst::Jmp(at))?;
                prog[at] = Inst::Split(at + 1, prog.len());
                return Ok(());
            };
            let mut skips = Vec::new();
            for _ in *min..*max {
                skips.push(push(prog, Inst::Split(0, 0))?);
                emit(prog, item)?;
            }
            let end = prog.len();
            for split in skips {
                prog[split] = Inst::Split(split + 1, end);
            }
        }
    }
    Ok(())
}

fn single(c: u32, mut mapped: impl Iterator<Item = char>) -> u32 {
    match (mapped.next(), mapped.next()) {
        (Some(one), None) => one as u32,
        _ => c,
    }
}
fn lower(c: u32) -> u32 {
    char::from_u32(c).map_or(c, |ch| single(c, ch.to_lowercase()))
}
fn upper(c: u32) -> u32 {
    char::from_u32(c).map_or(c, |ch| single(c, ch.to_uppercase()))
}

/// A compiled `matches` condition: does the pattern match anywhere in a text?
#[derive(Clone)]
pub struct Matcher {
    prog: Arc<Vec<Inst>>,
    ignore_case: bool,
    multiline: bool,
    dot_all: bool,
}

impl std::fmt::Debug for Matcher {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Matcher({} steps)", self.prog.len())
    }
}

/// Compile a pattern with its flags. The error says what is wrong with either.
pub fn compile_matcher(pattern: &str, flags: &str) -> PResult<Matcher> {
    if pattern.is_empty() {
        return Err(PatternError("the pattern is empty".into()));
    }
    if len16(pattern) > PipelineLimits::MAX_PATTERN_LENGTH {
        return Err(PatternError(format!(
            "the pattern is longer than {} characters",
            PipelineLimits::MAX_PATTERN_LENGTH
        )));
    }
    let mut seen = Vec::new();
    for flag in flags.chars() {
        if !ALLOWED_FLAGS.contains(flag) {
            return Err(PatternError(format!(
                "flag \"{flag}\" is not allowed (allowed: {ALLOWED_FLAGS})"
            )));
        }
        if seen.contains(&flag) {
            return Err(PatternError("a flag is repeated".into()));
        }
        seen.push(flag);
    }
    let mut prog = Vec::new();
    emit(&mut prog, &parse_pattern(pattern)?)?;
    push(&mut prog, Inst::Match)?;
    Ok(Matcher {
        prog: Arc::new(prog),
        ignore_case: flags.contains('i'),
        multiline: flags.contains('m'),
        dot_all: flags.contains('s'),
    })
}

impl Matcher {
    /// Does the pattern match somewhere in `text` (its first `CONDITION_INPUT_CHARS` characters)?
    pub fn test(&self, text: &str) -> bool {
        let input: Vec<u32> = take16(text, PipelineLimits::CONDITION_INPUT_CHARS)
            .chars()
            .map(|c| c as u32)
            .collect();
        let n = input.len();
        let prog = &self.prog;
        let mut mark = vec![0u32; prog.len()];
        let mut generation = 0u32;
        let mut matched = false;
        let mut stack: Vec<usize> = Vec::new();
        let at = |p: isize| -> Option<u32> {
            if p >= 0 && (p as usize) < n {
                Some(input[p as usize])
            } else {
                None
            }
        };
        let holds = |k: Assertion, pos: usize| -> bool {
            let p = pos as isize;
            match k {
                Assertion::Start => pos == 0 || (self.multiline && is_line_end(input[pos - 1])),
                Assertion::End => pos == n || (self.multiline && is_line_end(input[pos])),
                Assertion::Word => is_word_char(at(p - 1)) != is_word_char(at(p)),
                Assertion::NotWord => is_word_char(at(p - 1)) == is_word_char(at(p)),
            }
        };
        let mut add = |list: &mut Vec<usize>,
                       start: usize,
                       pos: usize,
                       generation: u32,
                       matched: &mut bool| {
            stack.push(start);
            while let Some(pc) = stack.pop() {
                if mark[pc] == generation {
                    continue;
                }
                mark[pc] = generation;
                match &prog[pc] {
                    Inst::Jmp(x) => stack.push(*x),
                    Inst::Split(x, y) => {
                        stack.push(*y);
                        stack.push(*x);
                    }
                    Inst::Assert(k) => {
                        if holds(*k, pos) {
                            stack.push(pc + 1);
                        }
                    }
                    Inst::Match => *matched = true,
                    _ => list.push(pc),
                }
            }
        };

        let mut current = Vec::new();
        generation += 1;
        add(&mut current, 0, 0, generation, &mut matched);
        let mut pos = 0;
        while pos < n && !matched {
            let c = input[pos];
            let (lo, up) = if self.ignore_case {
                (lower(c), upper(c))
            } else {
                (c, c)
            };
            let mut next = Vec::new();
            generation += 1;
            for &pc in &current {
                let ok = match &prog[pc] {
                    Inst::Char(ic) => {
                        *ic == c
                            || (self.ignore_case && (*ic == lo || *ic == up || lower(*ic) == lo))
                    }
                    Inst::Any => self.dot_all || !is_line_end(c),
                    Inst::Set(r, neg) => {
                        let inside = in_ranges(r, c)
                            || (self.ignore_case && (in_ranges(r, lo) || in_ranges(r, up)));
                        inside != *neg
                    }
                    _ => false,
                };
                if ok {
                    add(&mut next, pc + 1, pos + 1, generation, &mut matched);
                }
            }
            // A match may start at any character.
            add(&mut next, 0, pos + 1, generation, &mut matched);
            current = next;
            pos += 1;
        }
        matched
    }
}
