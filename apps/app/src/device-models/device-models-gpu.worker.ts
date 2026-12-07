/// <reference lib="webworker" />
import wasmUrl from '#ort-webgpu-wasm?url'
import { serveDeviceModels } from './worker-main.ts'

/**
 * The on-device models' worker on onnxruntime-web's WebGPU build (the graphics chip): its build
 * leaves transformers.js its own import of that build (`vite.config.ts`' `ortForTransformers`), and
 * carries its WebAssembly GZIPPED (25.6 MiB as it is - over what Cloudflare serves as one file),
 * which `worker-main.ts` unpacks and checks byte for byte before the runtime gets it. Started only
 * for a model whose entry says `webgpu`, where WebGPU gives an adapter.
 */
// onnxruntime-web: the same module transformers.js imports in this build (`ortForTransformers`).
serveDeviceModels({ device: 'webgpu', wasmUrl, ort: () => import('onnxruntime-web/webgpu') })
