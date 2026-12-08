# Changelog

The extension's own versions (`manifest.json`), newest first. Not published on the site.

## 1.2.0 / 2026-12-08

- **One choice per capability** (#361, #363, #368, #370): images, speech to text, read aloud, search
  by meaning and decisions each have one picker, with "On this device" as a provider and every
  model's state (downloaded, download with its size, not available here and why). The assistant
  sees what can run now and uses the model in Settings; another one, and a paid one above all,
  only when you name it or pick it - a model that is not downloaded is never run in its place.

- **Decisions** (Settings → Models, off by default): a small decision model answers the agent's
  closed questions (a direct answer or a plan, continue or finish after a failed step) with a
  choice and a probability, in place of a model call - Google's or OpenAI's Decisions API, or
  OpenRouter's, with the key you already connected; a model of your own server that returns
  token logprobs; or a multilingual classifier on this device (mDeBERTa-v3 XNLI, about 340 MB,
  downloaded once after a consent, run by the bundled onnxruntime). Below its threshold, or when
  it is slow or fails, the ordinary model call runs. Its calls are counted in the usage.
- **Fine settings** (#367): per model - context window, thinking, output cap, tool calls - and
  Settings → Models → Advanced for the agent (compaction, plan and step limits, budgets); all on
  Auto by default.
- **Model lists** (#357, #358): only models that can run the agent in the chat lists ("Show all
  models" for the rest, with why); a searchable picker for catalogues of thousands.
- **A chat moved to a smaller model** is summarised to fit its window; a failed run says why, in
  words (#356). An answer you give the assistant's question leads to that work in the same run (#366).
- **Appearance** (#352): Standard, Glass, Paper or High contrast.
- **More models on this device**, where the extension's build runs them (on the processor):
  LCM-Dreamshaper v7 pictures, Parakeet TDT, Canary, Nemotron, Moonshine Streaming and Qwen3-ASR
  speech to text, Kitten TTS and Phonon voices (#324-#341).
- On the cores 1.5.0 and agent-web-ui 1.7.0.
