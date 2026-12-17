# dudko_agent_flutter_llamadart

A model that runs **on the device** for the [`dudko_agent`](https://pub.dev/packages/dudko_agent) Dart core and the
[`dudko_agent_flutter`](https://pub.dev/packages/dudko_agent_flutter) chat: an `OnDeviceRuntime` over
[`llamadart`](https://pub.dev/packages/llamadart) (llama.cpp). A GGUF file from the disk or from an
https address, the model's own chat template, streamed answers, a stop mid-stream, the unload - on
Android, iOS, macOS, Linux and Windows. No key, no server, nothing leaves the device after the
model is on it.

It is its own package so that an app with a cloud agent pulls no native LLM runtime: neither
`dudko_agent` nor `dudko_agent_flutter` depends on it.

> **Read this first: the build downloads native libraries.** `llamadart` has no native code of its
> own in the pub package. Its build hook runs when your app (or `dart run` / `dart test`) is built
> and **downloads prebuilt native libraries from GitHub releases** of
> [`leehack/llamadart-native`](https://github.com/leehack/llamadart-native) (llama.cpp, MIT) -
> and, unless you narrow it as shown below, of one more runtime you do not need here (LiteRT-LM). A build
> machine without access to github.com cannot build an app with this package. Whether your product
> may ship binaries built by a third party is your decision; see [Licences](#licences).

## Use

```yaml
# pubspec.yaml of the APP (pub reads `hooks.user_defines` only from the root package)
dependencies:
  dudko_agent: ^0.2.0
  dudko_agent_flutter_llamadart: ^0.1.0

hooks:
  user_defines:
    llamadart:
      # llama.cpp only: without this line the hook also downloads the LiteRT-LM runtime.
      llamadart_native_runtimes: [llama_cpp]
      # The backends bundled into the app, per platform. `cpu` is the smallest; Apple platforms
      # always get Metal. `vulkan` / `opencl` add a GPU path; `cuda` and `blas` bring libraries
      # under licences of their own (see Licences).
      llamadart_native_backends:
        platforms:
          linux: [cpu]
          windows: [cpu]
          android: [cpu]
```

```dart
import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter_llamadart/dudko_agent_flutter_llamadart.dart';

final runtime = LlamadartRuntime(
  models: {
    // A name of yours → where the model is.
    'small': LlamaModelSource.url(
      Uri.parse('https://example.com/models/model-q4_k_m.gguf'),
      sha256: '…64 hex digits…',
    ),
    'bundled': LlamaModelSource.file('/path/to/model.gguf'),
  },
  // Without a policy an address is refused: only files load.
  download: ModelDownloadPolicy(
    directory: modelsDirectory, // under the app's support directory
    maxBytes: 3 * 1024 * 1024 * 1024,
    allowedHosts: {'example.com', '*.example-cdn.com'},
  ),
);

final model = await createOnDeviceModel(
  runtime,
  'small',
  onProgress: (r) => print('${(r.progress * 100).round()}% ${r.text}'),
);
final agent = await createAgent(AgentConfig(model: model, tools: {/* … */}));
final result = await agent.run('…');
await unloadOnDeviceModel(model); // the memory back
```

A model id is a name from `models`, an https address, or a file path - in that order.

In a Flutter app the same runtime goes into `dudko_agent_flutter`'s `LocalModelController`:

```dart
final dir = await getApplicationSupportDirectory(); // path_provider
final runtime = LlamadartRuntime(
  download: ModelDownloadPolicy(directory: '${dir.path}/models', maxBytes: …, allowedHosts: {…}),
);
final controller = LocalModelController(modelId, createOnDeviceEngine(runtime));
```

A whole app around it - a picker of pinned models, the consent before a download, the progress
with Stop, Delete, a file of the person's own, the platform set-up and the licence notices - is
the Flutter app: [`apps/app-flutter`](https://github.com/dudko-dev/agents/tree/main/apps/app-flutter) (`lib/engines/llama_runtime.dart`
is its download policy; its README, "A model on this device", says what each platform needs).

### What the runtime does

| The seam (`OnDeviceRuntime` / `OnDeviceSession`) | Here |
| --- | --- |
| `load(modelId)` | a file, or a guarded download with progress (0 - 90 % the download, then the engine's start) |
| `contextWindowTokens` | the window the engine runs: `createOnDeviceModel(contextWindowTokens:)`, else `LlamaRuntimeSettings.contextSize`, else llamadart's default (4096) - the engine caps it at what the model was trained with |
| `generate` | streamed, through the model's own chat template (llama.cpp's Jinja); the engine's token counts and finish reason |
| `jsonSchema` | a grammar that holds the answer to the schema (`LlamaRuntimeSettings.constrainJson`, on by default) |
| `abortSignal`, a cancelled stream | the engine's generation is stopped, and the next call waits until it has let go |
| one generation at a time | calls queue; the engine has one context |
| `unload()` | stops what runs, frees the model; the core loads it again on the next call |
| `supported` / `unsupportedMessage` | Android, iOS, macOS, Linux, Windows; never the web |

Tools work through the core's **prompted** mode (a JSON reply the core parses), as for every
on-device model - llama.cpp's own tool-call templates are not used. Whether a model drives a tool is
a property of the model, and size alone does not tell: measured on a 4-core CPU with the same
question (CI, below), Phi-4-mini-instruct (3.8B) drove the tool in every run, while SmolLM2-360M,
Qwen2.5-1.5B-Instruct and granite-3.3-2b-instruct never did - they answered without calling it.
Try your model on your tools before you rely on it.

`LlamaRuntimeSettings`: `contextSize`, `threads`, `gpuLayers` (`0` = the CPU only; unset =
llamadart's choice for the device), `constrainJson`, `enableThinking`.

`LlamaOnDeviceRuntime` is the same runtime over a `LlamaBinding` you pass - the seam the unit tests
drive with a fake engine; `LlamadartBinding` is the one file that touches `llamadart`.

## A model's address is a security boundary

The file a URL names is hundreds of megabytes of data that a native parser then reads. So the
download is this package's own (`downloadModel`), not `llamadart`'s, and the engine only ever gets
a local path:

- **https only**, no credentials in the address;
- **every redirect is judged again** by the same rules (followed by hand, at most `maxRedirects`);
- **an optional host allow-list** (`allowedHosts`: exact names, or `*.suffix` for subdomains only);
  model hubs redirect to a CDN - list its host too;
- **a size cap the host sets** (`maxBytes`, required): checked against the announced length before
  a byte is written and against the bytes as they arrive;
- **the file is written under the directory the host names** (`directory`), under a name made
  from the address's hash and a sanitised last segment;
- **an optional SHA-256** (`LlamaModelSource.url(sha256:)`): the whole file is hashed before it gets
  its final name; a mismatch deletes it. Pin it for every model you ship: without it you trust
  whatever the address serves that day;
- a download that stopped is **taken up again** (`Range` + `If-Range` on a strong validator; a
  server that answers with the whole file starts it again), and a stop (`abortSignal`) keeps the
  part.

`ModelDownloadError.code` says which rule refused: `insecure_url`, `credentials_in_url`,
`host_not_allowed`, `too_many_redirects`, `too_large`, `checksum_mismatch`, `bad_checksum`,
`http_error`, `bad_response`, `timeout`.

A file path (`LlamaModelSource.file`) is not checked: it is the host's own file.

## Platforms and minimums

From `llamadart` 0.29 (check its README when you upgrade it):

| | Minimum | Notes |
| --- | --- | --- |
| Dart / Flutter | Dart 3.10.7, Flutter 3.38.6 | build hooks (native assets) |
| Android | arm64 / x86_64 | the minimum API level is llamadart's |
| iOS | **16.4** | a Flutter app also adds `llamadart_llama_cpp_flutter` (the Swift package with the xcframework) |
| macOS | **14.0** | the same companion package in a Flutter app |
| Linux | x64 / arm64, glibc | plain `dart test` / `dart run` work; the libraries link the system's `libgomp.so.1` and `libstdc++.so.6` (not bundled) |
| Windows | x64 / arm64 | the bundle carries Microsoft's Visual C++ runtime DLLs |
| Web | not supported by this package | use the browser's own model (`apps/app-flutter`'s Prompt API engine) |

The Apple minimums are your APP's: this package raises them, `dudko_agent_flutter` does not.

## What is verified, and what is not

`.github/workflows/flutter-on-device.yml` runs on a Linux x64 runner, CPU only: the unit tests, and
then **a real model** (SmolLM2-360M-Instruct, GGUF q8_0, pinned by revision and SHA-256) fetched
through this package's guarded download, loaded by the real llama.cpp, a streamed generation, a
stop mid-stream, a JSON schema, the `dudko_agent` loop with one tool in prompted mode, and the
unload - mechanics only, never wording.

That model never calls the tool, so a second job proves **a real tool call**: Phi-4-mini-instruct
(MIT; GGUF Q4_K_M, 2.49 GB, pinned by revision and SHA-256) runs the `dudko_agent` loop with one
tool whose answer exists nowhere else (a tracking code made at random in every run). Asserted: the
run finished, the tool was run at least once, its arguments fit its schema, and its result was in
a prompt the model was sent afterwards. Not asserted: what the model wrote, the plan's shape, which
order it asked about - those are reported. About three minutes a run: the model loads in 20-25 s,
writes 11-14 tokens/s, and the loop takes 40-55 s. CI asks one question at
temperature 0, so its runs are near-copies of each other (6 of 6 drove the tool); at temperature
0.7, where runs differ, 5 of 5 did. The job says that this model drives this tool through the
prompted mode - not how often models do.

A Flutter app with this package BUILDS for Android, iOS, macOS, Windows, Linux and the web (the
web without it): `apps/app-flutter`, in `ci.yml`'s "Flutter" job and `flutter-platforms.yml`.

Not verified: Android, iOS, macOS and Windows (nothing here was run on them - `apps/app-flutter` is built
for them, never started), any GPU backend.

## Licences

This package is MIT. What it brings:

- `llamadart` - MIT. `llamadart-native` (the prebuilt libraries) - MIT; llama.cpp inside - MIT.
- The archive the hook downloads for a platform holds **every** backend of that platform, the ones
  you did not pick included: for Linux x64 that is CPU, Vulkan, BLAS and **NVIDIA CUDA** runtime
  libraries (NVIDIA's own licence). Only the backends in `llamadart_native_backends` are bundled
  into your app; the rest stay in the build cache. Picking `cuda` or `blas` ships their libraries
  under their licences - check them.
- With `[llama_cpp]` and `[cpu]` the Linux x64 bundle is llama.cpp's own libraries and
  llamadart's wrapper, nothing else (CI lists them on every run). It carries no licence file: MIT
  asks for the notice, so add llama.cpp's and llamadart's to your app's licences.
- On Windows the bundle ships Microsoft's Visual C++ runtime DLLs (Microsoft's redistribution
  terms).
- Without `llamadart_native_runtimes: [llama_cpp]` the hook also downloads Google's LiteRT-LM
  runtime (Apache-2.0).
- **A model has a licence of its own**, and it is the host's business: this package ships none and
  checks none. Read the model card before you put an address into your app.
