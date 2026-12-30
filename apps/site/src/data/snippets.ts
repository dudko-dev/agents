// The quick starts of the packages' READMEs, shortened. Keep them runnable: they are what a visitor
// copies first.
export const SNIPPETS = [
  {
    id: 'node',
    label: 'Node',
    lang: 'ts',
    code: `import { createAgent } from '@dudko.dev/agent'

const agent = await createAgent({
  clientName: 'my-app',
  providerType: 'openai',
  apiKey: process.env.OPENAI_API_KEY!,
  model: 'gpt-4.1-mini',
  mcpServers: {
    docs: { url: 'https://mcp.example.com/mcp' },
  },
  maxIterations: 6,
  maxStepsPerTask: 8,
  logLevel: 'info',
})

const result = await agent.run({
  input: 'Find the latest pricing page and summarize the tiers.',
})

console.log(result.text)
await agent.close()`,
  },
  {
    id: 'browser',
    label: 'Browser',
    lang: 'ts',
    code: `import { createAgent, defineTool, VaultCredentialStore } from '@dudko.dev/agent-web'
import { z } from 'zod'

// The user's own key, encrypted at rest (WebCrypto + IndexedDB).
const credentials = new VaultCredentialStore()
await credentials.setApiKey('openai', userProvidedKey)

const agent = await createAgent({
  model: { providerType: 'openai', model: 'gpt-4o-mini', credentialRef: 'openai' },
  credentials,
  tools: {
    add_text: defineTool({
      description: 'Add a text block to the page.',
      inputSchema: z.object({ text: z.string() }),
      execute: async ({ text }) => addTextBlock(text), // your code
    }),
  },
})

const result = await agent.run('Add a centered title and a totals line', {
  onEvent: (e) => e.type === 'step.tool-call' && console.log(e.name, e.input),
})`,
  },
  {
    id: 'react',
    label: 'React',
    lang: 'tsx',
    code: `import { AgentProvider, AgentChat, useCredentials } from '@dudko.dev/agent-web-react'
import '@dudko.dev/agent-web-react/styles.css'

export function Assistant() {
  const credentials = useCredentials() // the encrypted vault

  return (
    <AgentProvider
      config={{
        model: { providerType: 'google', model: 'gemini-3.5-flash', credentialRef: 'google' },
        credentials: credentials.store,
        tools, // your app's actions, as tools
      }}
    >
      <AgentChat title="Assistant" style={{ height: 520 }} />
    </AgentProvider>
  )
}`,
  },
  {
    id: 'flutter',
    label: 'Flutter',
    lang: 'dart',
    code: `import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart';

// The person's own key, in the platform's secure storage.
final keys = ProviderCredentialStore(defaultVault());
await keys.saveKey(ref: 'anthropic', providerType: 'anthropic', apiKey: typedKey);

final controller = LocalAgentController(AgentConfig(
  model: const ProviderModelSpec(
    providerType: 'anthropic',
    model: 'claude-haiku-4-5',
    credentialRef: 'anthropic',
  ),
  credentials: keys,
));

// The whole chat, as a widget.
AgentChat(controller: controller, title: 'Assistant')`,
  },
  {
    id: 'dart',
    label: 'Dart',
    lang: 'dart',
    code: `import 'package:dudko_agent/dudko_agent.dart';

final agent = await createAgent(AgentConfig(
  model: const ProviderModelSpec(
    providerType: 'anthropic',
    model: 'claude-haiku-4-5',
    credentialRef: 'anthropic',
  ),
  credentials: myCredentialStore, // implements CredentialStore
  tools: {
    'lookup': defineTool(
      description: 'Look up an order by id.',
      inputSchema: const {
        'type': 'object',
        'properties': {'id': {'type': 'string'}},
        'required': ['id'],
      },
      execute: (input, options) async => lookup((input as Map)['id'] as String), // your code
    ),
  },
));

final result = await agent.run('Where is order 42?');
print(result.finalText);`,
  },
  {
    id: 'rust',
    label: 'Rust',
    lang: 'rust',
    code: `use dudko_agent::{
    AgentConfig, MapCredentialStore, ProviderModelSpec, RunOptions, create_agent, define_tool,
};
use serde_json::json;
use std::sync::Arc;

let spec = ProviderModelSpec::new("anthropic", "claude-haiku-4-5").credential_ref("anthropic");
let mut config = AgentConfig::new(spec);
let key = std::env::var("ANTHROPIC_API_KEY")?;
config.credentials = Some(Arc::new(MapCredentialStore([("anthropic".to_string(), key)].into())));
config.tools.insert(
    "lookup".into(),
    define_tool(
        "Look up an order by id.",
        json!({"type": "object", "properties": {"id": {"type": "string"}}, "required": ["id"]}),
        |input, _ctx| async move { Ok(json!({"id": input["id"], "status": "shipped"})) },
    ),
);

let agent = create_agent(config).await?;
let result = agent.run("Where is order 42?", RunOptions::default()).await?;
println!("{}", result.final_text);`,
  },
  {
    id: 'element',
    label: 'Any page',
    lang: 'html',
    code: `<dd-agent-chat chat-title="Assistant" style="height: 520px"></dd-agent-chat>

<script type="module">
  import '@dudko.dev/agent-web-element' // defines <dd-agent-chat>
  import { VaultCredentialStore } from '@dudko.dev/agent-web'

  // Until config is set, the element draws nothing.
  document.querySelector('dd-agent-chat').config = {
    model: { providerType: 'google', model: 'gemini-3.5-flash', credentialRef: 'google' },
    credentials: new VaultCredentialStore(), // the encrypted vault
  }
</script>`,
  },
  {
    id: 'vue',
    label: 'Vue',
    lang: 'vue',
    code: `<script setup lang="ts">
import { ref } from 'vue'
import { VaultCredentialStore } from '@dudko.dev/agent-web'
import { useAgent } from '@dudko.dev/agent-web-vue'

const { messages, isReady, isRunning, run, stop } = useAgent({
  model: { providerType: 'google', model: 'gemini-3.5-flash', credentialRef: 'google' },
  credentials: new VaultCredentialStore(),
})
const draft = ref('')
const send = () => (run(draft.value), (draft.value = ''))
</script>

<template>
  <p v-for="m in messages" :key="m.id" :class="m.role">{{ m.content }}</p>
  <form @submit.prevent="send">
    <input v-model="draft" aria-label="Message" />
    <button v-if="isRunning" type="button" @click="stop">Stop</button>
    <button v-else :disabled="!isReady">Send</button>
  </form>
</template>`,
  },
  {
    id: 'angular',
    label: 'Angular',
    lang: 'ts',
    code: `import { Component } from '@angular/core'
import { VaultCredentialStore } from '@dudko.dev/agent-web'
import { injectAgent } from '@dudko.dev/agent-web-angular'

@Component({
  selector: 'app-assistant',
  standalone: true,
  template: \`
    @for (m of agent.messages(); track m.id) {
      <p [class]="m.role">{{ m.content }}</p>
    }
    <input #box (keydown.enter)="agent.run(box.value); box.value = ''" />
  \`,
})
export class AssistantComponent {
  readonly agent = injectAgent({
    model: { providerType: 'google', model: 'gemini-3.5-flash', credentialRef: 'google' },
    credentials: new VaultCredentialStore(),
  })
}`,
  },
  {
    id: 'svelte',
    label: 'Svelte',
    lang: 'svelte',
    code: `<script>
  import { VaultCredentialStore } from '@dudko.dev/agent-web'
  import { createAgent } from '@dudko.dev/agent-web-svelte'

  const agent = createAgent({
    model: { providerType: 'google', model: 'gemini-3.5-flash', credentialRef: 'google' },
    credentials: new VaultCredentialStore(),
  })
  const { messages } = agent
  let text = $state('')
</script>

{#each $messages as m (m.id)}
  <p class={m.role}>{m.content}</p>
{/each}
<form onsubmit={(e) => (e.preventDefault(), agent.run(text), (text = ''))}>
  <input bind:value={text} />
  <button disabled={!$agent.isReady}>Send</button>
</form>`,
  },
] as const
