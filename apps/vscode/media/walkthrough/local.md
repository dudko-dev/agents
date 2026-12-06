# A model on your machine

With Ollama:

1. Pull a chat model that calls tools - Ollama's library marks them **tools**:
   `ollama pull <model>`.
2. Start the server with room for the agent (with less than 24 GB of GPU memory Ollama gives a
   model 4k tokens - too few):
   `OLLAMA_CONTEXT_LENGTH=32768 ollama serve` (the Ollama app: its Settings' context length).
3. In the chat: **OpenAI-compatible server**, address `http://localhost:11434/v1`, no key.
4. Set **Agent › Model: Context Window** to the same number (32768).

Search by meaning on the same server: `ollama pull bge-m3` (or `nomic-embed-text`), then in your
User settings **Code index**: Enabled, Provider `openai-compatible`, Model `bge-m3`, Base URL
`http://localhost:11434/v1`.

The chat's model then runs on your machine. What still goes out is what you choose: a role on a
hosted provider, the code index's embeddings provider, web search, your MCP servers.
