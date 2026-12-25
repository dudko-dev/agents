# Changelog

## 0.1.1

_2026-12-25_

- **The memory limit covers what the engine queues outside the guest's heap.** A program that sets
  and clears timers without end no longer grows the process (the queue for the host stays bounded,
  and is read in order in constant time); the arguments of `fs` calls waiting for an answer count
  against `memoryLimitBytes`; a module path is resolved only when its working memory fits what is
  left. A program within the limit behaves as before.
- README: third-party licences are named in "Licences" alone. No code change.

## 0.1.0

_2026-12-17_

- The first version: QuickJS (quickjs-ng 0.18.0, MIT) as the engine of `dudko_agent`'s `run_js`
  sandbox on the Dart VM - `quickJsSandboxWorker()` for `SandboxConfig.worker` (an isolate per
  run through the core's `sandboxIsolateWorker`), `loadQuickJsEngine`, `runQuickJsGuest`.
  Compiled from source by a build hook (`native_toolchain_c`), no prebuilt binary.
- The browser core's guest, behaviour for behaviour: its bootstrap (console, the printer, the
  result's serializer, timers, `fs`, `require`) copied character for character, scripts and ES
  modules, top-level await, workspace modules by path, the clock that stops while a file call
  waits.
- The limits held by the engine itself: the memory limit (QuickJS's and a counting allocator's),
  the stack limit, the time limit through QuickJS's interrupt handler, the output cap, no blocking
  `Atomics.wait`, no `std` / `os` module. The guest's host functions are C, never a call back into
  Dart: the run's isolate can be killed at any moment.
