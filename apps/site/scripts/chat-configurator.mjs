// The chat configurator's place on a docs page. A README marks it with an HTML comment -
// `<!-- chat-configurator: vue -->`, invisible on npm and GitHub - and sync-docs.mjs replaces the
// comment with the poster below: static HTML and nothing else. The site's script
// (src/components/ChatConfigurator.astro, on every docs page through DocsFooter.astro) turns a
// poster into the configurator on a click, loading the chat then; on a page without one it does
// nothing. The poster's CSS is that component's.

/** The frameworks a marker may name: the code tab the block shows first. */
export const CONFIGURATOR_FRAMEWORKS = ['react', 'element', 'vue', 'angular', 'svelte']

const LABEL = {
  react: 'React',
  element: 'plain HTML',
  vue: 'Vue',
  angular: 'Angular',
  svelte: 'Svelte',
}

/** The tabs of the controls a marker may open first (`<!-- chat-configurator: element design -->`). */
export const CONFIGURATOR_TABS = ['parts', 'design', 'agent', 'labels']

/** A marker on a line of its own (the whole line): a framework, then optionally the first tab. */
export const CONFIGURATOR_MARKER =
  /^<!--\s*chat-configurator:\s*([a-z]+)(?:\s+([a-z]+))?\s*-->[ \t]*$/gm

/** The size the poster announces: what a click loads (measured on a build, gzip). */
export const CONFIGURATOR_LOAD = 'about 460 KB gzip'

const PARTS_SAMPLE = [
  ['showActivity', true],
  ['showToolCalls', true],
  ['showThoughts', false],
  ['showUsage', true],
  ['showMedia', true],
  ['showFileChips', true],
]

/**
 * The poster for `framework`, as one block of raw HTML: no blank line (a Markdown HTML block ends
 * at one) and no indentation. Its art is `aria-hidden`; the button is the one thing to reach.
 */
export const configuratorPoster = (framework, tab = 'parts') => {
  if (!CONFIGURATOR_FRAMEWORKS.includes(framework))
    throw new Error(`chat-configurator: unknown framework "${framework}"`)
  if (!CONFIGURATOR_TABS.includes(tab)) throw new Error(`chat-configurator: unknown tab "${tab}"`)
  const rows = PARTS_SAMPLE.map(
    ([name, on]) =>
      `<div class="ccfg__poster-row"><i class="${on ? 'is-on' : ''}"></i><code>${name}</code></div>`,
  ).join('')
  return [
    `<div class="ccfg not-content" id="chat-configurator" data-chat-configurator data-framework="${framework}"${tab === 'parts' ? '' : ` data-tab="${tab}"`}>`,
    '<div class="ccfg__poster">',
    '<div class="ccfg__poster-art" aria-hidden="true">',
    '<div class="ccfg__poster-controls">',
    `<div class="ccfg__poster-tabs">${['Parts', 'Design', 'Agent', 'Labels'].map((t) => `<span${t.toLowerCase() === tab ? ' class="is-on"' : ''}>${t}</span>`).join('')}</div>`,
    rows,
    '</div>',
    '<div class="ccfg__poster-chat">',
    '<div class="ccfg__poster-head"><b>Assistant</b><span>1.2k tokens</span></div>',
    '<div class="ccfg__poster-msg ccfg__poster-msg--me">Prepare the release notes for v2.0 and email them to the team.</div>',
    '<div class="ccfg__poster-plan"><span class="is-done">Collect what changed in v2.0</span><span class="is-done">Ask which tone the notes should have</span><span class="is-done">Write release-notes.md and a cover picture</span><span class="is-run">Email the notes to the team</span></div>',
    '<div class="ccfg__poster-card"><span>The agent wants to run <code>send_email</code></span><span class="ccfg__poster-btns"><em>Allow once</em><em>Deny</em></span></div>',
    '<div class="ccfg__poster-input">Ask the agent to do something…</div>',
    '</div>',
    '</div>',
    '<div class="ccfg__poster-call">',
    '<p class="ccfg__poster-title">Configure the chat, see it work, copy the code</p>',
    `<p class="ccfg__poster-text">Switch the chat's parts, its look and the agent's features, and copy the code for ${LABEL[framework]}. A scripted model plays a run - a plan, tool calls, a question, a file, a picture, a consent card - with no key and nothing sent.</p>`,
    '<button type="button" class="ccfg__open">Open the configurator</button>',
    `<p class="ccfg__poster-size">Loads the chat on click: ${CONFIGURATOR_LOAD}</p>`,
    '</div>',
    '</div>',
    '</div>',
  ].join('\n')
}

/**
 * Replace every marker of a page's Markdown with its poster (outside code fences). Returns the
 * text and whether a block was placed (the page then drops its table of contents: the block takes
 * that width).
 */
export const placeConfigurator = (markdown) => {
  const parts = markdown.split(/(^(?:```|~~~)[\s\S]*?^(?:```|~~~).*$)/m)
  let placed = 0
  const text = parts
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(CONFIGURATOR_MARKER, (_m, framework, tab) => {
            placed += 1
            return configuratorPoster(framework, tab)
          }),
    )
    .join('')
  if (placed > 1) throw new Error('chat-configurator: one block per page')
  return { text, placed: placed === 1 }
}
