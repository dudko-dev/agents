# A provider, with your own key

The chat's setup card asks for a provider and its API key: Anthropic, OpenAI, Google, DeepSeek,
xAI, or your own server with OpenAI's API (Ollama, LM Studio, llama.cpp, vLLM - no key).

The key is checked against the provider's model list first and kept in VS Code's SecretStorage
(your system's keychain). It is sent to that provider only.

Adding a second provider does not change the models you use: pick one for the chat with the
model chip under the message box, or for one role in the chat's settings (⚙ → Models).
