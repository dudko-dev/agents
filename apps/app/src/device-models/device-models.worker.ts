/// <reference lib="webworker" />
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { serveDeviceModels } from './worker-main.ts'

/**
 * The on-device models' worker on onnxruntime-web's WebAssembly build (CPU): its build gives
 * transformers.js that build (`vite.config.ts`' `ortForTransformers`) and carries its WebAssembly
 * as the app's own hashed file. Everything else is `worker-main.ts`.
 */
// onnxruntime-web: the same module transformers.js imports in this build (`ortForTransformers`).
serveDeviceModels({ device: 'wasm', wasmUrl, ort: () => import('onnxruntime-web/wasm') })
