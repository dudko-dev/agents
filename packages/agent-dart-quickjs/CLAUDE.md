# dudko_agent_quickjs - instructions for Claude

On pub.dev under the publisher `dudko.dev`, published only by `publish-pub.yml` on a
`dudko_agent_quickjs-v<version>` tag (its first version by the owner, by hand) - `../agent-dart/PUBLISHING.md`. It
asks for the hosted `dudko_agent`; `pubspec_overrides.yaml` (never in the archive) resolves the
local copy here. `.pubignore` keeps `test/` out of the archive.

QuickJS (quickjs-ng, MIT) as the engine of `dudko_agent`'s `run_js` on the Dart VM. It plugs into
the core's seam, `sandboxIsolateWorker(loadEngine)`, and has no agent logic of its own. The core
owns the limits' values, the prompt, the module resolver's rules, the worker protocol and the
sanitizing of what comes back. This package is the guest's side of the browser core's
`sandbox/engine.ts` (`runGuest`), ported. It must behave the same, sentence for sentence.

## Layout

- `third_party/quickjs-ng/` - the QuickJS sources, UNMODIFIED, with their `LICENSE` and a
  `VERSION.md` (tag, commit, file list, how to update). `quickjs-libc.c` (std / os) is left out on
  purpose. Never add it.
- `src/dudko_quickjs.c` - the C shim. Exported functions are `qjsf_*`. It holds:
  - the runtime and its counting allocator, the interrupt handler with its deadline;
  - the host functions (console, timers, `fs` calls, `require`'s compile);
  - the module resolver and loader (`resolveModulePath`'s sentences, word for word);
  - a table of values handed to Dart by index.
- `hook/build.dart` - compiles the shim and QuickJS with `native_toolchain_c` into the asset
  `package:dudko_agent_quickjs/src/native.dart`.
- `lib/src/native.dart` - the `@Native` bindings and the `NativeFinalizer`.
- `lib/src/bootstrap.dart` - the browser core's `BOOTSTRAP`, copied character for character.
  `test/bootstrap_test.dart` compares it with `../agent-web/src/sandbox/engine.ts`. When that
  test fails, copy the new text in.
- `lib/src/guest.dart` - `runQuickJsGuest` (the `SandboxGuest`). It ports `runGuest`: the clock,
  the drain of timers and file calls, how the program settles, error descriptions.
- `lib/dudko_agent_quickjs.dart` - exports, `loadQuickJsEngine`, `quickJsSandboxWorker`.

## The rule that keeps the kill safe

**Native code never calls into Dart.** A Dart FFI callback that runs after `Isolate.kill` aborts
the whole process ("Cannot invoke native callback while unwind error propagates").

- Every function the guest can call is in C. Timers and file calls are queued in C, and Dart
  drains the queues after each entry.
- Output goes to a bounded buffer in C.
- Never add a `NativeCallable` or a `Pointer.fromFunction` to the guest's path.

A guest killed while in native code keeps running until its own deadline, then returns to Dart and
dies. The finalizer frees its runtime.

## Guards (a security boundary)

Each guard has a test named `guard: ...` in `test/guards_test.dart`. Each was mutation-checked:
break the guard, watch the named test fail, restore it.

| Guard | Where it lives |
| --- | --- |
| The time limit | The interrupt handler's deadline, the deadline's arming, CPU plus wall time, the clock stopped while a file call waits. |
| The memory limit | The counting allocator. `JS_SetMemoryLimit` is a backstop: with the allocator alone the tests still pass. |
| The stack limit | `JS_SetMaxStackSize`; `JS_UpdateStackTop` at depth 0. |
| No host access | No std / os. Modules by workspace path only: prefix, climb and extension checks. `JS_SetCanBlock(false)`. `fs` only for the served operations, at most `sandboxMaxHostCalls` calls. |
| Output caps | The cut in C as the guest prints; the result's serializer cap. |
| The isolate | A run frees its runtime. The finalizer frees it after a kill. A stop returns at once. |

A change to any of them needs the test and a mutation check again.

## Commands

```bash
dart pub get
dart analyze --fatal-infos
dart format --output=none --set-exit-if-changed lib test hook
dart test --concurrency=1   # the time limits are measured: one file at a time
```

The nx targets are `dart:*` (`project.json`). CI is `.github/workflows/dart-quickjs.yml` (Linux,
not required), and it runs the same commands. On a shared machine, run tests under the shared
`flock` and kill a hung `dart test` with `timeout -s KILL`: a guest stuck in native code ignores
SIGTERM until its deadline.

## Updating QuickJS

Follow `third_party/quickjs-ng/VERSION.md`:

1. Copy the listed files from the new tag, unmodified.
2. Check that the licence is still MIT, and update `NOTICE` if the copyrights changed.
3. Run the whole suite and the mutation checks of the guards that touch QuickJS's API: interrupt,
   memory, stack, `CanBlock`.
