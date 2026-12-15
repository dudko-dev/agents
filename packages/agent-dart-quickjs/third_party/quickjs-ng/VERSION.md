# QuickJS (quickjs-ng), vendored

- Source: https://github.com/quickjs-ng/quickjs, tag `v0.18.0`, commit
  `d7215b0ad3fc2c562e8317fd9bca058fd4863804`.
- Licence: MIT (`LICENSE` in this directory, the project's own file, unchanged).
  `libunicode-table.h` is generated from the Unicode Character Database and carries the Unicode
  License v3 in its header (permissive; keep the header).
- Files: exactly the library's sources (`quickjs.c`, `libregexp.c`, `libunicode.c`, `dtoa.c`) and
  the headers they include, copied unchanged. NOT here, on purpose: `quickjs-libc.c` / `.h` (the
  `std` and `os` modules: files, processes, sockets, timers), `qjs.c`, `qjsc.c`, the tests.
- To update: copy the same list of files from a newer tag, run the package's tests and the
  mutation checks in `../../CLAUDE.md`, change the tag and commit above and the CHANGELOG.
