//! The side of the index that ranks by meaning: vectors of the pieces' texts, their cosine
//! similarity to a query's, and which of them count. No model is called here: a host brings the
//! vectors.

use super::index::Scored;

/// The longest vector taken.
const MAX_DIMENSIONS: usize = 4_096;
/// The most pieces meaning brings into a ranking.
pub(super) const CANDIDATES: usize = 60;
/// ...and only those this close to the best one.
pub(super) const RELATIVE_CUT: f64 = 0.8;

/// The key of a text's vector: two FNV-1a runs over its UTF-16 units and its length, as the web
/// app and the Flutter app name it.
pub fn text_hash(text: &str) -> String {
    let units: Vec<u16> = text.encode_utf16().collect();
    let mut a: u32 = 0x811c_9dc5;
    let mut b: u32 = 0x0100_0193 ^ units.len() as u32;
    for unit in &units {
        a = (a ^ u32::from(*unit)).wrapping_mul(0x0100_0193);
        b = (b ^ u32::from(*unit)).wrapping_mul(0x0100_0193) ^ (b >> 13);
    }
    format!(
        "{}.{}.{}",
        base36(u64::from(a)),
        base36(u64::from(b)),
        base36(units.len() as u64)
    )
}

fn base36(mut n: u64) -> String {
    let mut digits = Vec::new();
    loop {
        digits.push(char::from_digit((n % 36) as u32, 36).unwrap_or('0'));
        n /= 36;
        if n == 0 {
            break;
        }
    }
    digits.iter().rev().collect()
}

/// A vector at unit length; none when it is not one (empty, too long, not finite, zero).
pub fn unit_vector(values: &[f64]) -> Option<Vec<f32>> {
    if values.is_empty() || values.len() > MAX_DIMENSIONS {
        return None;
    }
    let mut sum = 0.0;
    for x in values {
        if !x.is_finite() {
            return None;
        }
        sum += x * x;
    }
    if sum <= 0.0 {
        return None;
    }
    let norm = sum.sqrt();
    Some(values.iter().map(|x| (x / norm) as f32).collect())
}

/// The cosine similarity of two vectors of unit length and one size.
pub(super) fn cosine(a: &[f32], b: &[f32]) -> f64 {
    a.iter()
        .zip(b)
        .map(|(x, y)| f64::from(*x) * f64::from(*y))
        .sum()
}

/// The lowest similarity a piece may have to count as found by meaning: each embedding model
/// puts unrelated text at a level of its own. `model` is `provider|model|size`.
pub fn semantic_floor(model: &str) -> f64 {
    const FLOORS: [(&str, f64); 14] = [
        ("google|gemini-embedding-", 0.65),
        ("openai|text-embedding-ada-002|", 0.8),
        ("openai|text-embedding-3-", 0.35),
        ("qwen|text-embedding-v", 0.5),
        ("openrouter|openai/text-embedding-ada-002|", 0.8),
        ("openrouter|openai/text-embedding-3-", 0.35),
        ("openrouter|google/gemini-embedding-", 0.65),
        ("openrouter|baai/bge-m3|", 0.55),
        ("openrouter|qwen/qwen3-embedding-", 0.5),
        ("openrouter|intfloat/e5-", 0.8),
        ("openrouter|intfloat/multilingual-e5-", 0.8),
        ("device|multilingual-e5-small@", 0.8),
        ("device|multilingual-e5-small|", 0.8),
        ("device|embeddinggemma-2", 0.75),
    ];
    FLOORS
        .iter()
        .find(|(prefix, _)| {
            model.strip_prefix(prefix).is_some_and(|rest| {
                // This one name must end here ("-2", not "-20").
                *prefix != "device|embeddinggemma-2" || rest.starts_with(['@', '|'])
            })
        })
        // A model not named here: the highest of the modern ones.
        .map_or(0.65, |(_, floor)| *floor)
}

/// The pieces closest to a query, best first: at most [`CANDIDATES`], only those within
/// [`RELATIVE_CUT`] of the best, none under `floor` - so a query that matches nothing finds
/// nothing.
pub(super) fn cut(mut scored: Vec<Scored>, floor: f64) -> Vec<Scored> {
    // A kept vector that holds no numbers compares to nothing.
    scored.retain(|s| s.score.is_finite());
    scored.sort_by(Scored::best_first);
    let best = scored.first().map_or(0.0, |s| s.score);
    if best <= 0.0 || best < floor {
        return Vec::new();
    }
    let least = floor.max(best * RELATIVE_CUT);
    scored.retain(|s| s.score >= least);
    scored.truncate(CANDIDATES);
    scored
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn meaning_brings_in_only_so_many_pieces() {
        let scored = (0..CANDIDATES + 10)
            .map(|n| Scored {
                id: n.to_string(),
                score: 0.9,
            })
            .collect();
        assert_eq!(cut(scored, 0.65).len(), CANDIDATES);
    }

    #[test]
    fn each_model_has_its_floor_and_an_unknown_one_the_usual() {
        assert_eq!(semantic_floor("someone|new-model|768"), 0.65);
        assert_eq!(semantic_floor("device|embeddinggemma-2@main|768"), 0.75);
        assert_eq!(semantic_floor("device|embeddinggemma-2|768"), 0.75);
        // A later model of a longer name is not the one that was measured.
        assert_eq!(semantic_floor("device|embeddinggemma-20@main|768"), 0.65);
    }
}
