// The KV cache of a WebLLM model, from its `mlc-chat-config.json`: what each token of the window
// costs on the GPU, and the largest window the model itself takes. Pure; read by
// `webllm-catalogue.mjs` (which writes the numbers into `catalogue-data.ts`) and by the app's
// tests (`tests/device-window.test.ts`, against real configs in `tests/fixtures/device-chat/`).
//
// WebLLM 0.2.89 makes ONE paged KV cache of `context_window_size` tokens (`LLMChatPipeline`:
// `create_tir_paged_kv_cache` with `max_total_sequence_length` = the window): per token and per
// attention layer a key and a value of `num_key_value_heads × head_dim` numbers, in the build's
// float width (`q4f16` / `q0f16`: 2 bytes; `q4f32` / `q0f32`: 4). Layers that keep no KV cache
// do not count: Qwen3.5's linear-attention layers (`full_attention_interval`: one in four
// attends), LFM2's convolution layers (`layer_types`); their state is fixed, whatever the window.

/** The model's own settings, under `model_config` (Gemma 3's are under its `text_config`). */
const settingsOf = (config) => {
  const m = config?.model_config ?? {}
  return m.text_config ? { ...m, ...m.text_config } : m
}

/** Layers with a KV cache. */
export const attentionLayers = (config) => {
  const m = settingsOf(config)
  const layers = m.num_hidden_layers ?? m.n_layer ?? m.num_layers
  if (!Number.isInteger(layers) || layers <= 0) return undefined
  if (Array.isArray(m.layer_types))
    return m.layer_types.filter((t) => !/conv|linear|mamba|recurrent/i.test(String(t))).length
  if (Number.isInteger(m.full_attention_interval) && m.full_attention_interval > 1)
    return Math.floor(layers / m.full_attention_interval)
  return layers
}

/** Bytes of one number of the KV cache, by the build (`q4f16_1`: 2, `q4f32_1`: 4). */
export const kvWidth = (quantization) => (/f32/.test(String(quantization)) ? 4 : 2)

/**
 * Bytes of KV cache per token of the window (all layers) and per token of one layer (one GPU
 * buffer holds a layer's pages), or undefined when the config does not say enough.
 */
export const kvBytesOf = (config) => {
  const m = settingsOf(config)
  const heads = m.num_attention_heads ?? m.n_head
  const kvHeads = m.num_key_value_heads ?? m.num_kv_heads ?? heads
  const hidden = m.hidden_size ?? m.n_embd
  const dim = m.head_dim ?? (heads && hidden ? hidden / heads : undefined)
  const layers = attentionLayers(config)
  if (![kvHeads, dim, layers].every((n) => Number.isFinite(n) && n > 0)) return undefined
  const perLayer = 2 * kvHeads * dim * kvWidth(config?.quantization)
  return { perToken: perLayer * layers, perLayer }
}

/**
 * The largest window the model takes: its config's `context_window_size`. A model that attends
 * through a sliding window (`sliding_window_size` > 0 in its config or in WebLLM's overrides, or
 * no context window at all) keeps the window WebLLM gives it: its cache does not grow with one.
 */
export const maxWindowOf = (config, overrides = {}) => {
  const sliding = overrides.sliding_window_size ?? config?.sliding_window_size ?? -1
  const own = config?.context_window_size ?? -1
  if (sliding > 0 || own <= 0) return undefined
  return own
}
