# Changelog

## Unreleased

- **Decisions**: `dudkoAgent.decisionModel` lets a small decision model answer the agent's closed
  questions (a direct answer or a plan, continue or finish) with a choice and a probability, in
  place of a model call: Google's or OpenAI's Decisions API with the key you already set for that
  provider, or a server of yours (llama.cpp, vLLM) that returns token logprobs
  (`openai-compatible:<base URL>#<model>`). Off by default; `dudkoAgent.decisionThreshold`
  (default 0.8) - below it, or when the model is slow or fails, the ordinary model call runs.
