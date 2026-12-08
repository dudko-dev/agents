/** Models "downloaded" on a test device: a small, a middle and a large one of the short list. */
export const DEVICE_DOWNLOADED = [
  'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
  'Qwen3-1.7B-q4f16_1-MLC',
  'Qwen3-4B-q4f16_1-MLC',
]

/** The window each was recorded with at its download (`markDownloaded`): the agent's smallest. */
export const DEVICE_WINDOWS: ReadonlyMap<string, number> = new Map(
  DEVICE_DOWNLOADED.map((id) => [id, 8192]),
)
