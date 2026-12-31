//! Tools: the shape (`tool`), the JSON Schema subset checker (`schema`), the consent gate
//! (`approval`), the per-run wrapper (`wrap`), `ask_user`, `find_tools`, the tool mode, the
//! guarded fetch (`safe_fetch`, `web_fetch`) and what it asks and keeps of a site
//! (`site_consent`, `site_keys`).

pub mod approval;
pub mod ask_user;
pub mod mode;
pub mod safe_fetch;
pub mod schema;
pub mod search;
pub mod site_consent;
pub mod site_keys;
#[cfg(test)]
mod site_tests;
pub mod tool;
pub mod wait_clock;
pub mod web_fetch;
pub mod web_search;
pub mod wrap;
