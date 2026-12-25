# agent-flutter-llamadart — instructions for Claude

The Dart package `dudko_agent_flutter_llamadart`: an `OnDeviceRuntime` of the Dart core
(`dudko_agent`) over [`llamadart`](https://pub.dev/packages/llamadart) (llama.cpp, GGUF models).
Pure Dart - no Flutter, no `dudko_agent_flutter`: the seam it implements is the core's, so a CLI
and plain `dart test` can run it, and a Flutter host passes the same runtime to
`createOnDeviceEngine`. Not in `release-plan.mjs`. On pub.dev under the publisher `dudko.dev`, published only by `publish-pub.yml` on a
`dudko_agent_flutter_llamadart-v<version>` tag (its first version by the owner, by hand) - `../agent-dart/PUBLISHING.md`. It
asks for the hosted `dudko_agent`; `pubspec_overrides.yaml` (never in the archive) resolves the
local copy here. `.pubignore` keeps `test/` out of the archive.

It exists as its OWN package so that `dudko_agent` and `dudko_agent_flutter` never depend on a
native LLM runtime. Never add `llamadart` to either of them.

## Layout

- `lib/src/binding.dart` — the engine as this package sees it (`LlamaBinding`, `LlamaBindingModel`,
  plain value types). No llamadart type crosses it.
- `lib/src/llamadart_binding.dart` — `LlamadartBinding`: **the only file that imports
  `package:llamadart`**. Keep it that way: everything else is tested without native code.
- `lib/src/llamadart_runtime.dart` — `LlamadartRuntime`: the runtime with that binding as default.
- `lib/src/runtime.dart` — `LlamaOnDeviceRuntime` / `LlamaOnDeviceSession`: where a model comes
  from (a name, an address, a file), the load with progress, the window, the queue (one generation
  at a time, the next released only after the engine's subscription is cancelled), stop, unload.
- `lib/src/download.dart` — the guarded download. A SECURITY BOUNDARY (below).
- `test/download_test.dart`, `test/runtime_test.dart` — unit tests on a scripted `http.Client` and
  a fake binding. They import only `src/binding.dart`, `src/download.dart`, `src/runtime.dart` -
  never the barrel and never the two llamadart files.
- `test/real_model_test.dart` — the real llama.cpp and a real GGUF. Skipped without
  `LLAMADART_TEST_MODEL_URL` / `LLAMADART_TEST_MODEL`; CI sets them (`flutter-on-device.yml`).
  Mechanics only - never wording, never "the tool was called" (it is reported).
- `test/real_tool_call_test.dart` — a real TOOL CALL through the core's prompted mode, on a model
  big enough to drive one (CI: Phi-4-mini-instruct Q4_K_M, the job "Real tool call"). The same
  variables. Asserts mechanics: the run finished, the tool ran, its arguments fit its schema, its
  result (a code made at random in the run) was in a later prompt. Never the answer's wording, the
  plan's shape or which order was asked about. It prints every raw model output: read a failure
  there first. A red run means the model stopped driving the tool - after a change to the core's
  prompts or parser, a llamadart bump, or a new model. Do not soften the assertions and do not add
  a retry: find which of those it was. A candidate for the app's list is run by hand
  (`workflow_dispatch` with `tool_model_url` / `tool_model_sha256`, optionally `temperature`),
  which runs only this job, on that model. A replacement model is measured first (several runs, and
  with `LLAMADART_TEST_TEMPERATURE` above 0 for independent ones) and its licence read on the card.

## The README's "What is verified"

Its claims are CI's (`flutter-on-device.yml`: the unit and real-model tests, and the job "Real tool
call", on a Linux x64 runner, CPU only; `ci.yml`'s "Flutter" job and `flutter-platforms.yml` build
`apps/app-flutter`). The README is also a page of the site, so it names no workflow file: keep the
two true together.

## The build hook

`llamadart`'s build hook downloads prebuilt native libraries from GitHub releases whenever the
package is BUILT: `dart test`, `dart run`, a Flutter build. `dart pub get`, `dart analyze` and
`dart format` do not run it. Consequences:

- ANY `dart test` here downloads (~230 MB on Linux x64), the unit tests included. That is why all of
  this package's checks live in `flutter-on-device.yml` and none in the required `ci.yml`.
- On a machine that must not download native code, run the unit tests in a copy of the package
  without the two llamadart files, the barrel, the real test, the `llamadart` dependency and the
  `hooks:` section - the unit tests need none of them (see the layout rule above).
- `hooks.user_defines` in `pubspec.yaml` narrows the hook to llama.cpp + CPU. Pub reads it from the
  ROOT package only: it applies to this package's own tests, an app sets its own (the README).

## The download's guards

Each has a test named `guard: …` in `test/download_test.dart` and was mutation-checked (the guard
removed → a test fails). A change to `download.dart` keeps that: a new guard gets a test and a
mutation check, and no guard is duplicated by a second check that would hide its removal.

https only · no credentials in the address · the host allow-list (exact, or `*.suffix` for
subdomains only) · every redirect judged, followed by hand, counted · the announced size against
the cap before writing · the streamed size against the cap (a resumed part counts) · an existing
file over the cap refused · the file name sanitised and held inside the directory · the checksum's
format · the checksum of the whole file before the rename · an existing file against the checksum ·
a resumed download only on a strong validator, started again when the server sends the whole file ·
one download at a time per file.

The runtime's own: no policy → no download · an unsupported platform never reaches the engine ·
one generation at a time, the next after the engine let go · abort and cancel stop the engine ·
unload stops what runs, then frees, once · a load dropped meanwhile frees what it built.

## Commands

```bash
dart pub get
dart analyze --fatal-infos
dart format --output=none --set-exit-if-changed lib test
dart test test/download_test.dart test/runtime_test.dart   # builds: the hook downloads
dart test test/real_model_test.dart                         # skipped without a model in the env
dart test test/real_tool_call_test.dart                     # the same; needs a model that calls tools
```

nx: `dart:get`, `dart:analyze`, `dart:format-check`, `dart:test`, `dart:test-real`,
`dart:test-real-tool` (never `test` / `format:check`: the machines that run `pnpm check` have no
Dart).

## Conventions

- The Dart core's: single quotes, width 100, `dart analyze --fatal-infos` clean.
- llamadart is pre-1.0 and moves fast: a bump is made on purpose, with the README's table of
  minimums and the licence notes read again against its README, and the real-model run green.
- A new native backend or runtime in `hooks.user_defines` brings binaries under their own licence:
  check it (allowed: MIT / BSD / Apache-2.0 / ISC / Zlib, MPL-2.0 unmodified) and say it in the
  README's "Licences".
- Do not bump the version as part of a feature change.
