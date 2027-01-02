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

## Publishing

The seven packages are public: `@dudko.dev/agent-audio-native` and
`@dudko.dev/agent-audio-native-{darwin-arm64,darwin-x64,win32-x64,win32-arm64,linux-x64,linux-arm64}`.
Their seven versions and the crate's are one number (`tests-js/load.test.ts` holds them equal).

`release.yml` does not publish them, and the package stays out of
`.github/scripts/release-plan.mjs`: that workflow builds no binaries, so it would publish the main
package without its platform packages.

The first version is published by hand from the prebuild workflow's artifacts: npm's Trusted
Publishing is set per package and only on a package that exists. Publishing later versions is not
automated yet; they go the same way.

1. Run the **VS Code audio prebuild** workflow (`.github/workflows/vscode-audio-prebuild.yml`) from
   `main`, with macOS on. Its `audio-prebuild-*` artifacts hold the six binaries and their notices,
   each system's in a `<platform>-<arch>/` folder: put all six folders into `prebuilds/`. The Linux
   ones come from `tools/prebuild-linux.sh`, which refuses anything above glibc 2.28 (what VS Code
   itself needs); a Linux binary built by `tools/prebuild.mjs` on a new system asks for that
   system's glibc and is not one to ship.
2. `pnpm nx build @dudko.dev/agent-audio-native`, then `node tools/prepublish.mjs`: it copies each
   binary and its notices into `npm/<target>/` and writes `optionalDependencies` into
   `package.json` (`--check` only reports). Do not commit that change: an install of the repository
   would ask the registry for packages made from it.
3. `npm publish` in each `npm/<target>/` FIRST, then in the package itself: the main package names
   the others by exact version. Then restore `package.json`.

Automating it takes a workflow that builds the binaries before it publishes, and a Trusted Publisher
on each of the seven (this repository, that workflow's file, its environment).
