# Changelog

The extension's own versions (`manifest.json`), newest first. Not published on the site.

## Unreleased

- **Decisions** (Settings → Models, off by default): a small decision model answers the agent's
  closed questions (a direct answer or a plan, continue or finish after a failed step) with a
  choice and a probability, in place of a model call - Google's or OpenAI's Decisions API, or
  OpenRouter's, with the key you already connected; a model of your own server that returns
  token logprobs; or a multilingual classifier on this device (mDeBERTa-v3 XNLI, about 340 MB,
  downloaded once after a consent, run by the bundled onnxruntime). Below its threshold, or when
  it is slow or fails, the ordinary model call runs. Its calls are counted in the usage.
