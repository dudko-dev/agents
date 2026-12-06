import { DEVICE_MODELS, modelFileUrl, type DeviceModelId } from '../src/device-models/models.ts'

/**
 * TINY models made here, in the test setup - nothing downloaded, nothing committed (the tiny
 * random models on Hugging Face carry no licence): a few hundred bytes of ONNX each, written as
 * protobuf by hand, that the REAL transformers.js and onnxruntime-web load and run in the app's
 * worker. They answer through the same pipelines as the real models:
 *
 * - an "embedding model" (BERT, `feature-extraction`): `last_hidden_state = Gather(table,
 *   input_ids)` - each word of a tiny WordPiece vocabulary is a vector of CONCEPTS (plumbing,
 *   gardening), so a text's mean is the concepts it talks of, and "plumber invoice" is near "pipe
 *   repair" with no word in common;
 * - a "Whisper" (`automatic-speech-recognition`): the encoder transposes the features, the decoder
 *   is a bigram table - `logits = Gather(next, input_ids)` - that after `<|notimestamps|>` writes
 *   " on this device" and ends. Whatever it hears.
 * - a "Janus" (`MultiModalityCausalLM.generate_images`): its six parts, each a graph of a few
 *   nodes - the prompt's embeddings one vector whatever the words, the language model the
 *   identity, the image head a cycle of four image tokens, the decoder the tokens as a 24 × 24
 *   pattern tiled to 384 × 384 - so 576 tokens make the same striped picture, whatever it is asked.
 *
 * Served by `page.route` under the catalogue's own Hugging Face addresses (`modelFileUrl`).
 */

// ── protobuf, the few ONNX messages used ────────────────────────────────────────────────────────

const varint = (n: number | bigint): number[] => {
  let v = BigInt(n)
  const out: number[] = []
  do {
    let b = Number(v & 0x7fn)
    v >>= 7n
    if (v) b |= 0x80
    out.push(b)
  } while (v)
  return out
}
type Field = number[]
const key = (field: number, wire: number) => varint((field << 3) | wire)
const vInt = (field: number, n: number | bigint): Field => [...key(field, 0), ...varint(n)]
const bytes = (field: number, b: Uint8Array | number[]): Field => [
  ...key(field, 2),
  ...varint(b.length),
  ...b,
]
const str = (field: number, s: string): Field => bytes(field, [...new TextEncoder().encode(s)])
const msg = (field: number, ...parts: Field[]): Field => bytes(field, parts.flat())

const FLOAT = 1
const INT64 = 7

/** ValueInfoProto: a name and a tensor type of `elem` with these dims (a string: symbolic). */
const valueInfo = (field: number, name: string, elem: number, dims: (number | string)[]) =>
  msg(
    field,
    str(1, name),
    msg(
      2,
      msg(
        1,
        vInt(1, elem),
        msg(
          2,
          ...dims.map((d) => (typeof d === 'number' ? msg(1, vInt(1, d)) : msg(1, str(2, d)))),
        ),
      ),
    ),
  )

/** TensorProto of float32 values. */
const floatTensor = (name: string, dims: number[], values: number[]) => {
  const raw = new Uint8Array(new Float32Array(values).buffer)
  return msg(5, ...dims.map((d) => vInt(1, d)), vInt(2, FLOAT), str(8, name), bytes(9, raw))
}

const node = (op: string, inputs: string[], outputs: string[], attrs: Field[] = []): Field =>
  msg(1, ...inputs.map((i) => str(1, i)), ...outputs.map((o) => str(2, o)), str(4, op), ...attrs)

const intAttr = (name: string, i: number) => msg(5, str(1, name), vInt(3, i), vInt(20, 2))
const intsAttr = (name: string, ints: number[]) =>
  msg(5, str(1, name), ...ints.map((i) => vInt(8, i)), vInt(20, 7))

const model = (graph: Field[]): Uint8Array =>
  new Uint8Array([
    ...vInt(1, 8), // ir_version
    ...str(2, 'agents-e2e'),
    ...msg(7, ...graph),
    ...msg(8, str(1, ''), vInt(2, 17)), // opset 17
  ])

// ── the embedding model ─────────────────────────────────────────────────────────────────────────

const PLUMBING = ['payment', 'pipe', 'repair', 'plumber', 'invoice', 'кран', 'течёт', 'сантехник']
const GARDEN = ['compost', 'raised', 'beds', 'shed', 'garden']
const SPECIAL = ['[PAD]', '[UNK]', '[CLS]', '[SEP]']
const WORDS = [
  'query',
  'passage',
  ':',
  '.',
  ',',
  '#',
  'the',
  'for',
  'and',
  'by',
  'on',
  ...PLUMBING,
  ...GARDEN,
]
const VOCAB = [...SPECIAL, ...WORDS]
const DIM = 4

const embedTable = (): number[] =>
  VOCAB.flatMap((w) =>
    PLUMBING.includes(w)
      ? [1, 0, 0, 0.05]
      : GARDEN.includes(w)
        ? [0, 1, 0, 0.05]
        : // Every other token (the prefixes, the specials, unknown words) only a little of a third.
          [0, 0, 0.05, 0.05],
  )

const bertOnnx = () =>
  model([
    node('Gather', ['table', 'input_ids'], ['last_hidden_state'], [intAttr('axis', 0)]),
    str(2, 'tiny-bert'),
    floatTensor('table', [VOCAB.length, DIM], embedTable()),
    valueInfo(11, 'input_ids', INT64, ['batch', 'seq']),
    valueInfo(11, 'attention_mask', INT64, ['batch', 'seq']),
    valueInfo(12, 'last_hidden_state', FLOAT, ['batch', 'seq', DIM]),
  ])

const special = (id: number, content: string) => ({
  id,
  content,
  single_word: false,
  lstrip: false,
  rstrip: false,
  normalized: false,
  special: true,
})

const bertTokenizer = () => ({
  version: '1.0',
  truncation: null,
  padding: null,
  added_tokens: SPECIAL.map((s, i) => special(i, s)),
  normalizer: {
    type: 'BertNormalizer',
    clean_text: true,
    handle_chinese_chars: true,
    strip_accents: null,
    lowercase: true,
  },
  pre_tokenizer: { type: 'BertPreTokenizer' },
  post_processor: {
    type: 'TemplateProcessing',
    single: [
      { SpecialToken: { id: '[CLS]', type_id: 0 } },
      { Sequence: { id: 'A', type_id: 0 } },
      { SpecialToken: { id: '[SEP]', type_id: 0 } },
    ],
    pair: [
      { SpecialToken: { id: '[CLS]', type_id: 0 } },
      { Sequence: { id: 'A', type_id: 0 } },
      { SpecialToken: { id: '[SEP]', type_id: 0 } },
      { Sequence: { id: 'B', type_id: 1 } },
      { SpecialToken: { id: '[SEP]', type_id: 1 } },
    ],
    special_tokens: {
      '[CLS]': { id: '[CLS]', ids: [2], tokens: ['[CLS]'] },
      '[SEP]': { id: '[SEP]', ids: [3], tokens: ['[SEP]'] },
    },
  },
  decoder: { type: 'WordPiece', prefix: '##', cleanup: true },
  model: {
    type: 'WordPiece',
    unk_token: '[UNK]',
    continuing_subword_prefix: '##',
    max_input_chars_per_word: 100,
    vocab: Object.fromEntries(VOCAB.map((w, i) => [w, i])),
  },
})

// ── the Whisper ─────────────────────────────────────────────────────────────────────────────────

/** The text tokens first (below `<|notimestamps|>`: above it are timestamps), then the specials. */
const W_TEXT = ['Ġon', 'Ġthis', 'Ġdevice']
const W_SPECIAL = [
  '<|endoftext|>',
  '<|startoftranscript|>',
  '<|en|>',
  '<|ru|>',
  '<|translate|>',
  '<|transcribe|>',
  '<|notimestamps|>',
]
const W_VOCAB = [...W_TEXT, ...W_SPECIAL]
const wid = (t: string) => W_VOCAB.indexOf(t)
export const HEARD_ON_DEVICE = 'on this device'

/** next[a] = the logits after token a: one hot on what follows it. */
const nextTable = (): number[] => {
  const V = W_VOCAB.length
  const follows: Record<string, string> = {
    '<|notimestamps|>': 'Ġon',
    Ġon: 'Ġthis',
    Ġthis: 'Ġdevice',
  }
  const out: number[] = []
  for (const t of W_VOCAB) {
    const next = wid(follows[t] ?? '<|endoftext|>')
    for (let j = 0; j < V; j++) out.push(j === next ? 10 : 0)
  }
  return out
}

const whisperEncoder = () =>
  model([
    node('Transpose', ['input_features'], ['last_hidden_state'], [intsAttr('perm', [0, 2, 1])]),
    str(2, 'tiny-whisper-encoder'),
    valueInfo(11, 'input_features', FLOAT, ['batch', 80, 3000]),
    valueInfo(12, 'last_hidden_state', FLOAT, ['batch', 3000, 80]),
  ])

const whisperDecoder = () =>
  model([
    node('Gather', ['next', 'input_ids'], ['logits'], [intAttr('axis', 0)]),
    str(2, 'tiny-whisper-decoder'),
    floatTensor('next', [W_VOCAB.length, W_VOCAB.length], nextTable()),
    valueInfo(11, 'input_ids', INT64, ['batch', 'seq']),
    valueInfo(11, 'encoder_hidden_states', FLOAT, ['batch', 'enc', 80]),
    valueInfo(12, 'logits', FLOAT, ['batch', 'seq', W_VOCAB.length]),
  ])

const whisperTokenizer = () => ({
  version: '1.0',
  truncation: null,
  padding: null,
  added_tokens: W_SPECIAL.map((s) => special(wid(s), s)),
  normalizer: null,
  pre_tokenizer: {
    type: 'ByteLevel',
    add_prefix_space: false,
    trim_offsets: true,
    use_regex: true,
  },
  post_processor: null,
  decoder: { type: 'ByteLevel', add_prefix_space: true, trim_offsets: true, use_regex: true },
  model: {
    type: 'BPE',
    dropout: null,
    unk_token: null,
    continuing_subword_prefix: '',
    end_of_word_suffix: '',
    fuse_unk: false,
    vocab: Object.fromEntries(W_VOCAB.map((w, i) => [w, i])),
    merges: [],
  },
})

const whisperGeneration = () => ({
  decoder_start_token_id: wid('<|startoftranscript|>'),
  eos_token_id: wid('<|endoftext|>'),
  pad_token_id: wid('<|endoftext|>'),
  bos_token_id: wid('<|endoftext|>'),
  is_multilingual: true,
  lang_to_id: { '<|en|>': wid('<|en|>'), '<|ru|>': wid('<|ru|>') },
  task_to_id: { translate: wid('<|translate|>'), transcribe: wid('<|transcribe|>') },
  no_timestamps_token_id: wid('<|notimestamps|>'),
  max_length: 24,
  suppress_tokens: [],
  begin_suppress_tokens: [],
})

// ── the Janus ───────────────────────────────────────────────────────────────────────────────────

/** TensorProto of int64 values. */
const int64Tensor = (name: string, dims: number[], values: number[]) => {
  const raw = new Uint8Array(new BigInt64Array(values.map(BigInt)).buffer)
  return msg(5, ...dims.map((d) => vInt(1, d)), vInt(2, INT64), str(8, name), bytes(9, raw))
}

const J_SPECIAL = [
  '<｜begin▁of▁sentence｜>',
  '<｜end▁of▁sentence｜>',
  '<｜▁pad▁｜>',
  '<image_placeholder>',
  '<begin_of_image>',
  '<end_of_image>',
]
const J_WORDS = ['<|User|>', '<|Assistant|>', ':', '[UNK]']
const J_VOCAB = [...J_SPECIAL, ...J_WORDS]
const jid = (t: string) => J_VOCAB.indexOf(t)
const J_DIM = 4
/** Image tokens of the tiny Janus: four, in a cycle (0 → 1 → 2 → 3 → 0). */
const J_IMAGE_TOKENS = 4
/** As the real one: 576 tokens a picture (24 × 24), each a 16 × 16 tile of a 384 × 384 picture. */
export const TINY_IMAGE_TOKENS = 576

/** Every word of the prompt: the same embedding (image token 0's), so the first token made is 1. */
const janusPromptEmbeds = () =>
  model([
    node('Gather', ['table', 'input_ids'], ['inputs_embeds'], [intAttr('axis', 0)]),
    str(2, 'tiny-janus-prepare'),
    floatTensor(
      'table',
      [J_VOCAB.length, J_DIM],
      J_VOCAB.flatMap(() => [1, 0, 0, 0]),
    ),
    valueInfo(11, 'input_ids', INT64, ['batch', 'seq']),
    valueInfo(12, 'inputs_embeds', FLOAT, ['batch', 'seq', J_DIM]),
  ])

/** The language model: the identity (no cache - every step gets the newest token's embedding). */
const janusLanguageModel = () =>
  model([
    node('Identity', ['inputs_embeds'], ['hidden_states']),
    str(2, 'tiny-janus-language-model'),
    valueInfo(11, 'inputs_embeds', FLOAT, ['batch', 'seq', J_DIM]),
    valueInfo(11, 'attention_mask', INT64, ['batch', 'total']),
    valueInfo(12, 'hidden_states', FLOAT, ['batch', 'seq', J_DIM]),
  ])

/** A head: `logits = hidden_states × weights` (`vocab` wide). */
const janusHead = (name: string, vocab: number, weights: number[]) =>
  model([
    node('MatMul', ['hidden_states', 'weights'], ['logits']),
    str(2, name),
    floatTensor('weights', [J_DIM, vocab], weights),
    valueInfo(11, 'hidden_states', FLOAT, ['batch', 'seq', J_DIM]),
    valueInfo(12, 'logits', FLOAT, ['batch', 'seq', vocab]),
  ])

/** The image head: token i's embedding points at token i + 1 (mod 4), by far. */
const janusGenHead = () => {
  const w: number[] = []
  for (let i = 0; i < J_DIM; i++)
    for (let j = 0; j < J_IMAGE_TOKENS; j++) w.push(j === (i + 1) % J_IMAGE_TOKENS ? 60 : 0)
  return janusHead('tiny-janus-gen-head', J_IMAGE_TOKENS, w)
}

/** Image token i's embedding: the i-th unit vector. */
const janusImageEmbeds = () =>
  model([
    node('Gather', ['table', 'image_ids'], ['inputs_embeds'], [intAttr('axis', 0)]),
    str(2, 'tiny-janus-gen-img-embeds'),
    floatTensor(
      'table',
      [J_IMAGE_TOKENS, J_DIM],
      Array.from({ length: J_IMAGE_TOKENS * J_DIM }, (_, k) =>
        Math.floor(k / J_DIM) === k % J_DIM ? 1 : 0,
      ),
    ),
    valueInfo(11, 'image_ids', INT64, ['batch', 'seq']),
    valueInfo(12, 'inputs_embeds', FLOAT, ['batch', 'seq', J_DIM]),
  ])

/** The decoder: the 576 tokens as a 24 × 24 pattern in [-1, 1], three colours, tiled 16 times. */
const janusDecoder = () =>
  model([
    node('Cast', ['generated_tokens'], ['t'], [intAttr('to', FLOAT)]),
    node('Div', ['t', 'three_halves'], ['t2']),
    node('Sub', ['t2', 'one'], ['v']),
    node('Reshape', ['v', 'grid'], ['red']),
    node('Neg', ['red'], ['green']),
    node('Mul', ['red', 'tenth'], ['blue']),
    node('Concat', ['red', 'green', 'blue'], ['small'], [intAttr('axis', 1)]),
    node('Tile', ['small', 'repeats'], ['decoded_image']),
    str(2, 'tiny-janus-image-decode'),
    floatTensor('three_halves', [], [1.5]),
    floatTensor('one', [], [1]),
    floatTensor('tenth', [], [0.1]),
    int64Tensor('grid', [4], [1, 1, 24, 24]),
    int64Tensor('repeats', [4], [1, 1, 16, 16]),
    valueInfo(11, 'generated_tokens', INT64, ['batch', 'seq']),
    valueInfo(12, 'decoded_image', FLOAT, [1, 3, 384, 384]),
  ])

const janusTokenizer = () => ({
  version: '1.0',
  truncation: null,
  padding: null,
  added_tokens: J_SPECIAL.map((s) => special(jid(s), s)),
  normalizer: null,
  pre_tokenizer: { type: 'WhitespaceSplit' },
  post_processor: null,
  decoder: null,
  model: {
    type: 'WordLevel',
    unk_token: '[UNK]',
    vocab: Object.fromEntries(J_VOCAB.map((w, i) => [w, i])),
  },
})

// ── the Chatterbox ──────────────────────────────────────────────────────────────────────────────

/** Speech tokens a tiny Chatterbox writes before it stops - whatever it is asked to say. */
export const TINY_SPEECH_TOKENS = 24
const C_STOP_SPEECH = 6562
const C_START_SPEECH = 6561
/** The ids it knows: every id up to the stop token (text and speech share one table). */
const C_VOCAB = C_STOP_SPEECH + 1
/** One dimension per state: state k makes speech token k + 1, the last one the stop token. */
const C_DIM = TINY_SPEECH_TOKENS + 1

/** Every text id and the start of speech: state 0; speech token k: state k (else state 0). */
const chatterboxEmbedTable = (): number[] => {
  const out: number[] = []
  for (let id = 0; id < C_VOCAB; id++) {
    const state = id >= 1 && id <= TINY_SPEECH_TOKENS && id < C_START_SPEECH ? id : 0
    for (let d = 0; d < C_DIM; d++) out.push(d === state ? 1 : 0)
  }
  return out
}

const chatterboxEmbedTokens = () =>
  model([
    node('Gather', ['table', 'input_ids'], ['inputs_embeds'], [intAttr('axis', 0)]),
    str(2, 'tiny-chatterbox-embed-tokens'),
    floatTensor('table', [C_VOCAB, C_DIM], chatterboxEmbedTable()),
    valueInfo(11, 'input_ids', INT64, ['batch', 'seq']),
    valueInfo(12, 'inputs_embeds', FLOAT, ['batch', 'seq', C_DIM]),
  ])

/** The speaker: fixed outputs of the right shapes, whatever the clip (it is read, not used). */
const chatterboxSpeechEncoder = () =>
  model([
    node('ReduceMean', ['audio_values'], ['level'], [intAttr('keepdims', 0)]),
    node('Identity', ['features'], ['audio_features']),
    node('Identity', ['tokens'], ['audio_tokens']),
    node('Identity', ['embedding'], ['speaker_embeddings']),
    node('Identity', ['mel'], ['speaker_features']),
    str(2, 'tiny-chatterbox-speech-encoder'),
    floatTensor('features', [1, 2, C_DIM], new Array(2 * C_DIM).fill(0)),
    int64Tensor('tokens', [1, 2], [0, 0]),
    floatTensor('embedding', [1, 4], [0.1, 0.2, 0.3, 0.4]),
    floatTensor('mel', [1, 2, 80], new Array(160).fill(0)),
    valueInfo(11, 'audio_values', FLOAT, ['batch', 'samples']),
    valueInfo(12, 'audio_features', FLOAT, [1, 2, C_DIM]),
    valueInfo(12, 'audio_tokens', INT64, [1, 2]),
    valueInfo(12, 'speaker_embeddings', FLOAT, [1, 4]),
    valueInfo(12, 'speaker_features', FLOAT, [1, 2, 80]),
    valueInfo(12, 'level', FLOAT, []),
  ])

/** The language model with its head: state k points at speech token k + 1, the last at stop. */
const chatterboxLanguageModel = () => {
  const w: number[] = []
  for (let d = 0; d < C_DIM; d++)
    for (let v = 0; v < C_VOCAB; v++)
      w.push(v === (d < TINY_SPEECH_TOKENS ? d + 1 : C_STOP_SPEECH) ? 60 : 0)
  return model([
    node('MatMul', ['inputs_embeds', 'weights'], ['logits']),
    str(2, 'tiny-chatterbox-language-model'),
    floatTensor('weights', [C_DIM, C_VOCAB], w),
    valueInfo(11, 'inputs_embeds', FLOAT, ['batch', 'seq', C_DIM]),
    valueInfo(11, 'attention_mask', INT64, ['batch', 'total']),
    valueInfo(12, 'logits', FLOAT, ['batch', 'seq', C_VOCAB]),
  ])
}

/** The voice: every speech token a tenth of a second of a tone that rises with the token. */
const chatterboxDecoder = () =>
  model([
    node('Cast', ['speech_tokens'], ['t'], [intAttr('to', FLOAT)]),
    node('Mul', ['t', 'step'], ['level']),
    node('Tile', ['level', 'repeats'], ['flat']),
    node('Sin', ['flat'], ['waveform']),
    str(2, 'tiny-chatterbox-conditional-decoder'),
    floatTensor('step', [], [0.05]),
    int64Tensor('repeats', [2], [1, 2400]),
    valueInfo(11, 'speech_tokens', INT64, ['batch', 'seq']),
    valueInfo(11, 'speaker_features', FLOAT, ['batch', 'frames', 80]),
    valueInfo(11, 'speaker_embeddings', FLOAT, ['batch', 4]),
    valueInfo(12, 'waveform', FLOAT, ['batch', 'samples']),
  ])

const C_SPECIAL: [string, number][] = [
  ['[START]', 255],
  ['[STOP]', 0],
  ['[START_SPEECH]', C_START_SPEECH],
]
/** Every word is unknown: one id, which the embeddings take as state 0. */
const C_UNK: [string, number] = ['[UNK]', 1]

const chatterboxTokenizer = () => ({
  version: '1.0',
  truncation: null,
  padding: null,
  added_tokens: C_SPECIAL.map(([t, id]) => special(id, t)),
  normalizer: null,
  pre_tokenizer: { type: 'WhitespaceSplit' },
  post_processor: {
    type: 'TemplateProcessing',
    single: [
      { SpecialToken: { id: '[START]', type_id: 0 } },
      { Sequence: { id: 'A', type_id: 0 } },
      { SpecialToken: { id: '[STOP]', type_id: 0 } },
      { SpecialToken: { id: '[START_SPEECH]', type_id: 0 } },
      { SpecialToken: { id: '[START_SPEECH]', type_id: 0 } },
    ],
    pair: [],
    special_tokens: Object.fromEntries(
      C_SPECIAL.map(([t, id]) => [t, { id: t, ids: [id], tokens: [t] }]),
    ),
  },
  decoder: null,
  model: {
    type: 'WordLevel',
    unk_token: '[UNK]',
    // Contiguous ids for the model's own words; the specials beyond them are added tokens.
    vocab: Object.fromEntries([['[STOP]', 0], C_UNK]),
  },
})

const json = (v: unknown) => new TextEncoder().encode(JSON.stringify(v))

/** Every file of a model of the catalogue, as the tiny stand-in (by its path in the repository). */
export const tinyFiles = (id: DeviceModelId): Map<string, Uint8Array> => {
  const files = new Map<string, Uint8Array>()
  if (id === 'multilingual-e5-small') {
    files.set(
      'config.json',
      json({
        model_type: 'bert',
        architectures: ['BertModel'],
        hidden_size: DIM,
        vocab_size: VOCAB.length,
      }),
    )
    files.set(
      'tokenizer_config.json',
      json({
        tokenizer_class: 'BertTokenizer',
        do_lower_case: true,
        model_max_length: 512,
        pad_token: '[PAD]',
        unk_token: '[UNK]',
        cls_token: '[CLS]',
        sep_token: '[SEP]',
      }),
    )
    files.set('tokenizer.json', json(bertTokenizer()))
    files.set('onnx/model_quantized.onnx', bertOnnx())
  } else if (DEVICE_MODELS[id].kind === 'speech') {
    files.set(
      'config.json',
      json({
        model_type: 'chatterbox',
        text_config: {
          model_type: 'llama',
          hidden_size: C_DIM,
          num_attention_heads: 1,
          num_key_value_heads: 1,
          num_hidden_layers: 1,
          head_dim: C_DIM,
          vocab_size: C_VOCAB,
        },
      }),
    )
    files.set(
      'generation_config.json',
      json({ eos_token_id: C_STOP_SPEECH, bos_token_id: 255, pad_token_id: 0 }),
    )
    files.set(
      'preprocessor_config.json',
      json({
        feature_extractor_type: 'ChatterboxFeatureExtractor',
        processor_class: 'ChatterboxProcessor',
        sampling_rate: 24000,
      }),
    )
    files.set('tokenizer.json', json(chatterboxTokenizer()))
    files.set(
      'tokenizer_config.json',
      json({
        tokenizer_class: 'PreTrainedTokenizerFast',
        model_max_length: 2048,
        unk_token: '[UNK]',
      }),
    )
    files.set('onnx/embed_tokens.onnx', chatterboxEmbedTokens())
    files.set('onnx/speech_encoder.onnx', chatterboxSpeechEncoder())
    files.set('onnx/language_model_q4.onnx', chatterboxLanguageModel())
    files.set('onnx/conditional_decoder.onnx', chatterboxDecoder())
    // The real parts keep their weights beside them; the tiny ones carry theirs inside (its
    // config names no external data), so these are downloaded and kept, never read.
    for (const part of [
      'embed_tokens',
      'speech_encoder',
      'language_model_q4',
      'conditional_decoder',
    ])
      files.set(`onnx/${part}.onnx_data`, new TextEncoder().encode(`tiny ${part} data`))
  } else if (DEVICE_MODELS[id].kind === 'image') {
    files.set(
      'config.json',
      json({
        model_type: 'multi_modality',
        architectures: ['MultiModalityCausalLM'],
        language_config: {
          model_type: 'llama',
          hidden_size: J_DIM,
          num_attention_heads: 1,
          num_key_value_heads: 1,
          num_hidden_layers: 1,
          vocab_size: J_VOCAB.length,
        },
      }),
    )
    files.set(
      'generation_config.json',
      json({
        bos_token_id: jid('<｜begin▁of▁sentence｜>'),
        // Past the image tokens: the image head never names it.
        eos_token_id: 99,
        pad_token_id: jid('<｜▁pad▁｜>'),
        do_sample: true,
        temperature: 0.7,
        top_p: 0.95,
      }),
    )
    files.set(
      'preprocessor_config.json',
      json({
        image_processor_type: 'VLMImageProcessor',
        processor_class: 'VLChatProcessor',
        image_size: 384,
        min_size: 14,
        image_mean: [0.5, 0.5, 0.5],
        image_std: [0.5, 0.5, 0.5],
        do_normalize: true,
        rescale_factor: 1 / 255,
        background_color: [127, 127, 127],
      }),
    )
    files.set(
      'processor_config.json',
      json({
        processor_class: 'VLChatProcessor',
        image_tag: '<image_placeholder>',
        image_start_tag: '<begin_of_image>',
        image_end_tag: '<end_of_image>',
        num_image_tokens: TINY_IMAGE_TOKENS,
        add_special_token: false,
        sft_format: 'deepseek',
        mask_prompt: true,
        ignore_id: -100,
      }),
    )
    files.set(
      'special_tokens_map.json',
      json({
        bos_token: '<｜begin▁of▁sentence｜>',
        eos_token: '<｜end▁of▁sentence｜>',
        pad_token: '<｜▁pad▁｜>',
      }),
    )
    files.set('tokenizer.json', json(janusTokenizer()))
    files.set(
      'tokenizer_config.json',
      json({
        tokenizer_class: 'LlamaTokenizer',
        bos_token: '<｜begin▁of▁sentence｜>',
        eos_token: '<｜end▁of▁sentence｜>',
        pad_token: '<｜▁pad▁｜>',
        unk_token: '[UNK]',
        add_bos_token: false,
        model_max_length: 16384,
        chat_template: [
          {
            name: 'text_to_image',
            template:
              "{% for message in messages %}{{ message['role'] + ' : ' + message['content'] + ' ' }}{% endfor %}{% if add_generation_prompt %}{{ '<|Assistant|> : <begin_of_image>' }}{% endif %}",
          },
        ],
      }),
    )
    files.set('onnx/prepare_inputs_embeds_quantized.onnx', janusPromptEmbeds())
    files.set('onnx/language_model_q4.onnx', janusLanguageModel())
    files.set(
      'onnx/lm_head_q4.onnx',
      janusHead('tiny-janus-lm-head', J_VOCAB.length, new Array(J_DIM * J_VOCAB.length).fill(0)),
    )
    files.set('onnx/gen_head_q4.onnx', janusGenHead())
    files.set('onnx/gen_img_embeds_q4.onnx', janusImageEmbeds())
    files.set('onnx/image_decode_q4.onnx', janusDecoder())
  } else {
    files.set(
      'config.json',
      json({
        model_type: 'whisper',
        architectures: ['WhisperForConditionalGeneration'],
        d_model: 80,
        encoder_layers: 1,
        decoder_layers: 1,
        encoder_attention_heads: 1,
        decoder_attention_heads: 1,
        max_source_positions: 1500,
        max_target_positions: 448,
        num_mel_bins: 80,
        vocab_size: W_VOCAB.length,
        is_encoder_decoder: true,
        decoder_start_token_id: wid('<|startoftranscript|>'),
        eos_token_id: wid('<|endoftext|>'),
        pad_token_id: wid('<|endoftext|>'),
        bos_token_id: wid('<|endoftext|>'),
      }),
    )
    files.set('generation_config.json', json(whisperGeneration()))
    files.set(
      'preprocessor_config.json',
      json({
        feature_extractor_type: 'WhisperFeatureExtractor',
        feature_size: 80,
        sampling_rate: 16000,
        hop_length: 160,
        chunk_length: 30,
        n_fft: 400,
        n_samples: 480000,
        nb_max_frames: 3000,
        padding_side: 'right',
        padding_value: 0,
        return_attention_mask: false,
        processor_class: 'WhisperProcessor',
      }),
    )
    files.set(
      'tokenizer_config.json',
      json({
        tokenizer_class: 'WhisperTokenizer',
        model_max_length: 448,
        bos_token: '<|endoftext|>',
        eos_token: '<|endoftext|>',
        unk_token: '<|endoftext|>',
        pad_token: '<|endoftext|>',
      }),
    )
    files.set('tokenizer.json', json(whisperTokenizer()))
    // The model for the graphics chip names its 4-bit files (`dtype: 'q4'`): the same tiny graphs.
    const q = DEVICE_MODELS[id].dtype === 'q4' ? 'q4' : 'quantized'
    files.set(`onnx/encoder_model_${q}.onnx`, whisperEncoder())
    files.set(`onnx/decoder_model_merged_${q}.onnx`, whisperDecoder())
  }
  for (const f of DEVICE_MODELS[id].files)
    if (!files.has(f.path)) throw new Error(`tiny ${id}: no ${f.path}`)
  return files
}

/** The tiny files by their catalogue address (what the download asks Hugging Face for). */
export const tinyByUrl = (id: DeviceModelId): Map<string, Uint8Array> =>
  new Map([...tinyFiles(id)].map(([path, body]) => [modelFileUrl(id, path), body]))
