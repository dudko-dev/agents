// Types of `webllm-kv.mjs` (plain JavaScript, run by the generator; the tests type-check it).
export declare const attentionLayers: (config: unknown) => number | undefined
export declare const kvWidth: (quantization: unknown) => 2 | 4
export declare const kvBytesOf: (config: unknown) => { perToken: number; perLayer: number } | undefined
export declare const maxWindowOf: (
  config: unknown,
  overrides?: { sliding_window_size?: number },
) => number | undefined
