# dudko_agent_quickjs

The JavaScript engine of [`dudko_agent`](https://pub.dev/packages/dudko_agent)'s `run_js` sandbox on the Dart VM: Android,
iOS, macOS, Linux, Windows and a server. [QuickJS](https://github.com/quickjs-ng/quickjs)
(quickjs-ng, MIT) by FFI, compiled from source when your app is built. Each run gets its own
isolate, and the engine holds the run's time, memory and stack limits itself.

The browser keeps its own sandbox. On the web, `dudko_agent` uses the browser core's sandbox
worker (`sandboxWebWorker`: QuickJS compiled to WebAssembly, in a Web Worker). This package is for
the VM only, and it does not build for the web.

## Enabling it

```yaml
dependencies:
  dudko_agent: ^0.2.0
  dudko_agent_quickjs: ^0.1.0
```

```dart
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_quickjs/dudko_agent_quickjs.dart';

final agent = createAgent(AgentConfig(
  model: model,
  sandbox: SandboxConfig(worker: quickJsSandboxWorker()),
));
```

`quickJsSandboxWorker()` is `sandboxIsolateWorker(loadQuickJsEngine)`. Every run gets a fresh
isolate, a fresh QuickJS runtime and a fresh context. Nothing carries over from one run to the
next. `runQuickJsGuest` is the engine itself (a `SandboxGuest`), for a host that builds its own
worker.

### Building

The build hook (`hook/build.dart`, `native_toolchain_c`) compiles the QuickJS C sources that ship
in this package (`third_party/quickjs-ng`) into a shared library. The library is bundled with
your app as a native asset. The build needs a C compiler:

- Clang or GCC on Linux.
- Xcode's command-line tools on macOS and iOS.
- The Android NDK for Android.
- MSVC (Visual Studio 2022 or newer) on Windows.

Nothing is downloaded at build time, and the repository holds no prebuilt binary.

Native assets need Dart 3.10 or newer (Flutter 3.38 or newer). `dart test` and `dart run` build
the library the first time.

The CI here builds and tests on Linux x64 only. The macOS, iOS, Android and Windows builds come
from the same hook and the same sources, but they haven't been run yet.

## The limits

The agent's side sets the limits. They are `SandboxConfig`'s fields, and the core floors and caps
them. This engine holds them like this:

| Limit | What holds it |
| --- | --- |
| `timeoutMs` (5 s by default, at most 60 s) | QuickJS's interrupt handler checks a deadline inside the engine, in loops, in promise jobs and in timer callbacks. The run ends with `TimeoutError: the run was stopped after N ms`. The clock counts CPU time in the guest, plus wall time while the guest waits on its timers. It stops while a file call waits for the host (for example, a person's consent). |
| `memoryLimitBytes` (32 MiB by default, at most 256 MiB) | A counting allocator under the runtime refuses an allocation past the limit, with QuickJS's own memory limit as a backstop. The run ends with `InternalError: out of memory: the run reached its memory limit`. |
| The stack | 256 KiB of JavaScript stack (`guestStackBytes`). Deep recursion is a `RangeError: Maximum call stack size exceeded`, and so is a deeply nested `JSON.parse` or `eval`. |
| `maxOutputChars` (8000 by default) | What the guest prints is cut in C as it is printed, and the result is cut by the bootstrap. The agent's side cuts both again. |
| File calls | At most 500 `fs` calls per run, and only the operations the agent serves. |
| Timers | At most 1000 armed at once. |

On top of those limits, the agent kills the run's isolate at `timeoutMs` plus a grace, whatever
the guest is doing.

### No host access

The guest gets only ECMAScript and what the bootstrap gives it: `console`, `setTimeout` /
`setInterval` and their clears, `fs` (bound to the agent's file tools, behind its consent gate),
`require` and `import` of workspace files by path (`./lib.js`, `.js`, `.mjs` and `.json` only).

There is no QuickJS `std` or `os` module, so the guest has no file, network or process access
and no `fetch`. `Atomics.wait` never blocks.

### A stop

Every function the guest can call is C. Native code never calls into Dart, so the isolate can
be killed at any moment without taking the process down.

A stop, whether the agent's own (`AbortSignal`) or its kill at the limit, returns to the agent
at once. A guest that is busy inside QuickJS at that moment keeps one CPU core busy until its
own deadline. Then it returns to Dart, the isolate dies, and a `NativeFinalizer` frees its
runtime. `liveQuickJsRuntimes()` counts the runtimes that are not freed yet.

## Licences

This package is MIT ([LICENSE](https://github.com/dudko-dev/agents/tree/main/packages/agent-dart-quickjs/LICENSE)). QuickJS (quickjs-ng 0.18.0, unmodified, see
[third_party/quickjs-ng/VERSION.md](https://github.com/dudko-dev/agents/tree/main/packages/agent-dart-quickjs/third_party/quickjs-ng/VERSION.md)) is MIT
([third_party/quickjs-ng/LICENSE](https://github.com/dudko-dev/agents/tree/main/packages/agent-dart-quickjs/third_party/quickjs-ng/LICENSE)). Its Unicode tables carry
data under the Unicode License v3.

An app that ships this package ships QuickJS: add its licence to your app's licences, as
[NOTICE](https://github.com/dudko-dev/agents/tree/main/packages/agent-dart-quickjs/NOTICE) says.
