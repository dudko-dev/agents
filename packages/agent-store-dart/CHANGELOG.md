# Changelog

## 0.1.2

_2026-12-25_

- `mergeChat`: a merged chat's total lacked the media and decision calls of the turns merged in
  (`mediaCalls`, `imagesGenerated`, `speechCharacters`, `transcriptionSeconds`,
  `decisionCalls`): only the token counts were added up. Every number a usage holds is summed now.
- `chatTitle` (and so the title a merged save writes) has no control characters: the escape codes
  of pasted terminal output or the stray bytes of a PDF's text stayed in a title.

## 0.1.1

_2026-12-24_

- The contract's `tombstones.scrub`, which blanks what tombstones written before still hold: the
  arguments are checked. A tombstone now holds nothing but its key, its number and its times.
- The contract's `vectors.forget`, `vectors.get` and `vectors.delete`: the arguments are checked,
  their caps (`maxItems`) included. A backend may not have the three, and then answers
  `invalid_argument` "not implemented: <op>".
- The contract's `messages.patchChat`, a save of a chat by what changed, and `messageCount` in a
  chat's header: the arguments are checked. A backend may not have the operation, and then answers
  `invalid_argument` "not implemented: messages.patchChat".

## 0.1.0

_2026-12-20_

- The first version: the agent's storage ports (`packages/agent-protocol/storage`, contract version
  1) as pure Dart, split out of `dudko_agent_store_sqlite` so a host depends on the contract and
  not on a backend: `StorageBackend`, `StorageError`, `StorageNotice` and the contract's constants,
  the id and ordering helpers (`refId`, `compareCodePoints`), the merge of a chat two windows save
  (`mergeChat`) and the check of a call's arguments (`ArgsValidator`, generated from the contract's
  JSON Schema).
- The key rule of records an older store held: `keyOf` (the id a key is stored under, and the key
  itself as `legacyKey` when it differs), `keyBack`, `legacyId` (with `%` encoded as well as control
  characters) and `legacyPrefix` for a listing by prefix. Tested against the contract's
  `fixtures/legacy/ids.json`.
- A test holds the package pure: no `dart:io`, `dart:ffi`, `dart:html`, `dart:js` or `dart:isolate`
  in `lib/`, and no dependency but `crypto`.
