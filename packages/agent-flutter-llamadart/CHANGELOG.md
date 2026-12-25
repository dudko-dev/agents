# Changelog

## 0.1.1

_2026-12-25_

- Two downloads of one address at once no longer write the same part file: downloads into one file
  take turns, and the next one finds the finished file (or takes up the part where the one before
  stopped).
- README: written for its users only (no CI files named), and third-party licences are named in
  "Licences" alone. No code change.

## 0.1.0

_2026-12-17_

- The first version: `LlamadartRuntime`, an `OnDeviceRuntime` of the Dart core `dudko_agent` over
  [`llamadart`](https://pub.dev/packages/llamadart) (llama.cpp) - a GGUF model from a file or from
  an https address, the window, streamed generation with the model's own chat template, a stop
  mid-stream, the unload, one generation at a time, JSON held to a schema by a grammar.
- A guarded download for a model's address (`ModelDownloadPolicy`, `downloadModel`): https only,
  every redirect judged again, an optional host allow-list, a size cap the host sets, the file
  under the directory the host names, an optional SHA-256, taken up again where it stopped.
