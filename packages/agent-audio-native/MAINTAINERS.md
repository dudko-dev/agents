# Maintaining @dudko.dev/agent-audio-native

What the README does not say: how it is built, checked and published.

## Layout

- `src/` - the Rust crate `dudko-agent-audio` (`publish = false`: never on crates.io). `dsp/` is
  the signal processing with no device and no Node in it (the echo canceller behind `dsp/echo.rs`,
  the delay aligner, the resampler, the playback queue, the reference's ring in step with the
  microphone - `dsp/reference.rs`); `device.rs` is cpal; `node.rs` the
  Node-API surface. Cargo features: `device`, `node` (default both).
- `lib/index.ts` - the loader and the types, built by tsup into `dist/` (ESM and CommonJS). The
  types there are written by hand to match `node.rs`: change both.
- `npm/<target>/` - one package per system (`os`, `cpu`, `main: audio.node`). The binaries are not
  in git.
- `tests/echo.rs` - the offline echo measurement; `tests-js/` - the loader's tests.

## Checks

```bash
pnpm nx run-many -t typecheck format:check build test -p @dudko.dev/agent-audio-native   # no Rust needed
pnpm nx run-many -t rust:format-check rust:check rust:test rust:licenses -p @dudko.dev/agent-audio-native
node tools/prebuild.mjs [--target <rust triple>]   # prebuilds/<platform>-<arch>/audio.node + notices
bash tools/prebuild-linux.sh <rust triple>         # the Linux binary to ship (docker): glibc 2.28
```

`rust:test` runs without the `node` feature: a test program has no Node to give it the Node-API
symbols. Linux needs `libasound2-dev` to build. `tools/check_licenses.py` fails on a crate in
`Cargo.lock` under anything but MIT, BSD, Apache-2.0, ISC, Zlib, Unicode or the Unlicense (or
MPL-2.0, as an unmodified dependency); `tools/test_check_licenses.py` tests how it reads an expression.
`ci.yml`'s "Native audio module" job runs the `rust:*` targets on Linux when this folder changes
(not for a draft); the workflow `vscode-audio-prebuild.yml` (by hand) runs them on macOS, Windows and
Linux and builds the binaries.

## Threads

The sound callbacks only copy: the loudspeaker's takes samples from the queue (a `try_lock`, no
allocation, nothing freed there) and writes them into a lock-free ring, the microphone's pairs its
samples with that ring and hands them on. The canceller runs on a thread of its own. The devices are
opened and closed on another, so a system that hangs holds neither `start()` (it returns at once; the
outcome is an event) nor `stop()` (half a second at most).

## Publishing (not set up; nothing here publishes)

The package is not in `.github/scripts/release-plan.mjs` and no workflow publishes it. What a first
publication needs:

0. A Linux binary built by `tools/prebuild.mjs` on a new system asks for that system's glibc; the
   ones to ship come from `tools/prebuild-linux.sh`, which refuses anything above glibc 2.28 (what
   VS Code itself needs). `"private": true` in `package.json` becomes `false` - in the release pull request, not before.
   The repository holds every public package to a docs page on the site, a row in every README's
   family table, the docs overview, the landing page and the root README
   (`.github/scripts/readme-family.test.mjs` names each missing piece), and the site
   must not present a package npm does not have. That pull request adds those, and the package to
   `release-plan.mjs` if `release.yml` is to publish it.
1. Seven names on npm: `@dudko.dev/agent-audio-native` and
   `@dudko.dev/agent-audio-native-{darwin-arm64,darwin-x64,win32-x64,win32-arm64,linux-x64,linux-arm64}`.
   npm's Trusted Publishing is set per package and only on a package that exists, so the first
   version of each is published by hand, and then each gets its Trusted Publisher (this
   repository, the workflow file that will publish, its environment).
2. The binaries, built on their own systems (the prebuild workflow's artifacts), in `prebuilds/`.
3. `node tools/prepublish.mjs` - copies each binary and its notices into `npm/<target>/` and writes
   `optionalDependencies` into `package.json` (`--check` only reports). Do not commit that change:
   an install of the repository would ask the registry for packages made from it.
4. `npm publish` in each `npm/<target>/` FIRST, then in the package itself - the main package
   names the others by exact version.

The seven versions and the crate's are one number (`tests-js/load.test.ts` holds them equal).
