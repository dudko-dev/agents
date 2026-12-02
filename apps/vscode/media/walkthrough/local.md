# A model on your machine

With Ollama:

1. Pull a model that calls tools (Ollama's library marks them **tools**).
2. Start the server with room for the agent:
   `OLLAMA_CONTEXT_LENGTH=32768 ollama serve` (the Ollama app: its Settings' context length)
3. In the chat: **OpenAI-compatible server**, address `http://localhost:11434/v1`, no key.
4. Set **Agent › Model: Context Window** to the same number (32768).

The chat's model then runs on your machine. What still goes out is what you choose: a role on a
hosted provider, the code index's embeddings provider, web search, your MCP servers.
