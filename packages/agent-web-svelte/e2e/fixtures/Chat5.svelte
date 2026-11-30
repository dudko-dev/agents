<!-- TEST-ONLY: the README's Svelte 5 example (runes), compiled by svelte/compiler at test time. -->
<script>
  import { createAgent } from '@dudko.dev/agent-web-svelte'

  let { config } = $props()
  const agent = createAgent(config)
  const { messages, pendingApprovals, pendingQuestions } = agent
  // A new config object builds a new agent; the same one changes nothing.
  $effect(() => agent.update(config))
  let text = $state('')
  // For the tests only (a server render has no `window`).
  globalThis.agentStore = agent

  const send = (event) => {
    event.preventDefault()
    if (!text.trim()) return
    agent.run(text)
    text = ''
  }
</script>

<p class="status">{$agent.status}</p>
<ul>
  {#each $messages as m (m.id)}
    <li class="msg {m.role}">{m.content}</li>
  {/each}
</ul>
{#each $pendingApprovals as a (a.id)}
  <div class="approval">
    {a.name}
    <button onclick={() => agent.approve(a.id)}>Allow</button>
    <button onclick={() => agent.deny(a.id)}>Deny</button>
  </div>
{/each}
{#each $pendingQuestions as q (q.id)}
  <div class="question">
    {q.question}
    {#each q.options ?? [] as o (o.label)}
      <button onclick={() => agent.answerQuestion(q.id, { choice: [o.label] })}>{o.label}</button>
    {/each}
  </div>
{/each}
<form onsubmit={send}>
  <input bind:value={text} aria-label="Message" />
  <button disabled={!$agent.isReady}>Send</button>
  {#if $agent.isRunning}<button type="button" onclick={agent.stop}>Stop</button>{/if}
</form>
