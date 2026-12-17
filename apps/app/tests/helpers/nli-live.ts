// The on-device decision classifier on its REAL weights, in Node (transformers.js 4.3.2 on
// onnxruntime-node): the files read from a folder the caller downloaded at the pinned commit
// (`DEVICE_DECISION_LIVE=<folder>`), the same premise, hypotheses and distribution the app's
// worker uses (`src/device-models/nli.ts`). Never in CI: no download here.
import { readFileSync } from 'node:fs'
import { entailmentDistribution, nliHypotheses, nliPremise } from '../../src/device-models/nli.ts'

export interface LabelledQuestion {
  id: string
  prompt: string
  options: { id: string; description?: string }[]
  context: string
  label: string
}

export const loadNli = async (folder: string, dtype: 'q8' | 'fp16' = 'q8') => {
  const tf = await import('@huggingface/transformers')
  tf.env.allowRemoteModels = false
  tf.env.allowLocalModels = true
  // The folder's parent is the "models" path, the folder's name the model's.
  const parts = folder.replace(/\/+$/, '').split('/')
  const repo = parts.pop() as string
  tf.env.localModelPath = `${parts.join('/')}/`
  const tokenizer = await tf.AutoTokenizer.from_pretrained(repo)
  const model = await tf.AutoModelForSequenceClassification.from_pretrained(repo, {
    dtype,
    // x86-64's ONNX Runtime has no fast float16 Gemm: the MatMul + Add pairs are left unfused
    // (the same numbers, minutes faster). Nothing changes for the 8-bit weights.
    session_options: {
      extra: { optimization: { disable_specified_optimizers: 'MatMulAddFusion' } },
    },
  })
  const config = JSON.parse(readFileSync(`${folder}/config.json`, 'utf8')) as {
    label2id: Record<string, number>
  }
  const entail = config.label2id.entailment ?? 0
  return async (q: Omit<LabelledQuestion, 'label'>): Promise<number[]> => {
    const premise = nliPremise(q)
    const hypotheses = nliHypotheses(q)
    const inputs = tokenizer(
      hypotheses.map(() => premise),
      { text_pair: hypotheses, padding: true, truncation: true, max_length: 512 },
    )
    const { logits } = (await model(inputs)) as { logits: { tolist(): number[][] } }
    return entailmentDistribution(logits.tolist().map((row) => row[entail]!))
  }
}
