# SQLite, vendored

- Source: the official amalgamation of SQLite 3.55.0,
  https://sqlite.org/2026/sqlite-amalgamation-3550000.zip (3,076,745 bytes).
  - SHA3-256 of the zip: `d1ae05ff834bde94ce8d795034d3727ea12fae09711b96703539ba580b824214`
    (the one sqlite.org's download page lists).
  - SHA-256 of the zip: `c3408626159420e3096ff78825648787eb92e3e1250ecbae1ea096cfeb1fd782`.
  - `SQLITE_SOURCE_ID`: `2026-12-07 14:18:39 c63252be05c68d554991a6c822b67595ea358916c16f2c27d1c611000e56a985`.
- Licence: public domain (https://sqlite.org/copyright.html). There is no licence file; the
  dedication is at the top of `sqlite3.c` and `sqlite3.h`.
- Files: `sqlite3.c` and `sqlite3.h` from the zip, UNCHANGED.
  - `sqlite3.c` SHA-256 `d16663a4682aed21b2e595c68d94758b94c1efba655636093cf18f12b4c1df5a`
  - `sqlite3.h` SHA-256 `40f64c4288bb9ec835d5f8926bfcbb610e715af625d4041a4d82beaaa3945ed6`
  - NOT here, on purpose: `shell.c` (the CLI: files, `.load`, `.system`) and `sqlite3ext.h`
    (loadable extensions, which this build compiles out).
- The compile options are not in these files: they are `#define`s at the top of
  `../../src/dudko_sqlite.c`, which includes `sqlite3.c` into one translation unit.
- To update: download the new amalgamation zip from https://sqlite.org/download.html, check its
  SHA3-256 against that page, copy the two files unchanged, update the numbers above, run the
  package's tests and the mutation checks in `../../CLAUDE.md`, and add a CHANGELOG entry. Keep
  the version the browser app's `@sqlite.org/sqlite-wasm` ships when you can, so native and web
  run the same SQLite.
