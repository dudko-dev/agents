<!-- TEST-ONLY: the README's Svelte 4 example, compiled by Svelte 4's compiler at test time. -->
<script>
  import { createAgent } from '@dudko.dev/agent-web-svelte'

  export let config
  const agent = createAgent(config)
  const { messages, pendingApprovals, pendingQuestions } = agent
  // A new config object builds a new agent; the same one changes nothing.
  $: agent.update(config)
  let text = ''
  // For the tests only (a server render has no `window`).
  globalThis.agentStore = agent

  const send = () => {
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
    <button on:click={() => agent.approve(a.id)}>Allow</button>
    <button on:click={() => agent.deny(a.id)}>Deny</button>
  </div>
{/each}
{#each $pendingQuestions as q (q.id)}
  <div class="question">
    {q.question}
    {#each q.options ?? [] as o (o.label)}
      <button on:click={() => agent.answerQuestion(q.id, { choice: [o.label] })}>{o.label}</button>
    {/each}
  </div>
{/each}
<form on:submit|preventDefault={send}>
  <input bind:value={text} aria-label="Message" />
  <button disabled={!$agent.isReady}>Send</button>
  {#if $agent.isRunning}<button type="button" on:click={agent.stop}>Stop</button>{/if}
</form>
