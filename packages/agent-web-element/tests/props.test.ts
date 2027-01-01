import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CHAT_OPTION_KEYS,
  COMPOSER_OPTION_KEYS,
  chatPropsOf,
  parseBackend,
  parseCredentials,
  parseSessionId,
  parseSessionPersist,
  parseLang,
  parsePageContextAttribute,
  parseSwitch,
  parseThinking,
  parseThinkingLevels,
  parseText,
  parseTheme,
  pickOptions,
  sessionOfStorageChange,
} from '../dist/element.js'

// What the element's inputs become for <AgentChat>: the pure half of the element, no DOM.

const md = { renderContent: 'MD', renderFileContent: 'MDFILE' }

test('parseTheme: the three names only, any case, blanks ignored', () => {
  assert.equal(parseTheme('dark'), 'dark')
  assert.equal(parseTheme(' LIGHT '), 'light')
  assert.equal(parseTheme('auto'), 'auto')
  for (const bad of ['', 'neon', 'dark;color:red', null, undefined, 1, {}])
    assert.equal(parseTheme(bad), undefined, String(bad))
})

test('parseThinking / parseThinkingLevels: the chat’s levels only, any case; the list in menu order', () => {
  assert.equal(parseThinking(' HIGH '), 'high')
  assert.equal(parseThinking('auto'), 'auto')
  for (const v of ['none', 'minimal', 'very', '', null, undefined])
    assert.equal(parseThinking(v as string), undefined, String(v))
  assert.deepEqual(parseThinkingLevels('high, auto  off bogus'), ['auto', 'off', 'high'])
  assert.equal(parseThinkingLevels('bogus'), undefined)
  assert.equal(parseThinkingLevels(null), undefined)
  // The chip is opt-in, like the other options the page sets.
  assert.ok(CHAT_OPTION_KEYS.includes('showThinking'))
  // The two searches are two switches, each taken on its own, and a search of one's own with them.
  const own = () => []
  assert.deepEqual(
    pickOptions({ showChatSearch: false, showFileSearch: true, fileSearch: own }, CHAT_OPTION_KEYS),
    { picked: { showChatSearch: false, showFileSearch: true, fileSearch: own }, dropped: [] },
  )
})

test('parseSwitch: yes / no words, else undefined', () => {
  for (const v of ['', 'true', 'on', 'YES', '1']) assert.equal(parseSwitch(v), true, v)
  for (const v of ['false', 'off', 'No', '0']) assert.equal(parseSwitch(v), false, v)
  assert.equal(parseSwitch(null), undefined)
  assert.equal(parseSwitch('maybe'), undefined)
})

test('parseLang: a BCP-47 shape only', () => {
  assert.equal(parseLang('ru'), 'ru')
  assert.equal(parseLang(' pt-BR '), 'pt-BR')
  assert.equal(parseLang('sr-Latn'), 'sr-Latn')
  for (const bad of ['', 'r', 'ru_RU', '../x', 'ru"><img', 'a'.repeat(40), null, 3])
    assert.equal(parseLang(bad), undefined, String(bad))
})

test('parseText: trimmed text, nothing when empty', () => {
  assert.equal(parseText('  Help  '), 'Help')
  assert.equal(parseText('   '), undefined)
  assert.equal(parseText(null), undefined)
})

test('guard options: only data keys are taken; render props, components, controller are not', () => {
  const render = () => null
  const { picked, dropped } = pickOptions(
    {
      showUsage: false,
      narrowWidth: 500,
      renderContent: render,
      renderMessage: render,
      components: {},
      controller: {},
      slots: {},
      style: { color: 'red' },
    },
    CHAT_OPTION_KEYS,
  )
  assert.deepEqual(picked, { showUsage: false, narrowWidth: 500 })
  assert.deepEqual(dropped.sort(), [
    'components',
    'controller',
    'renderContent',
    'renderMessage',
    'slots',
    'style',
  ])
  for (const key of CHAT_OPTION_KEYS) assert.doesNotMatch(key, /^render|^components$|^controller$/)
  for (const key of COMPOSER_OPTION_KEYS)
    assert.doesNotMatch(key, /^render|^toolbar|^controller$|^labels$|^files$/)
})

test('guard options: not a plain object → nothing taken', () => {
  class Opts {
    showUsage = false
  }
  for (const v of [null, undefined, 'x', [{ showUsage: false }], new Opts()])
    assert.deepEqual(pickOptions(v, CHAT_OPTION_KEYS), { picked: {}, dropped: [] })
})

test('guard dropZone: only the composer’s own words, never a ref', () => {
  assert.deepEqual(pickOptions({ dropZone: 'window' }, COMPOSER_OPTION_KEYS).picked, {
    dropZone: 'window',
  })
  const r = pickOptions({ dropZone: { current: null } }, COMPOSER_OPTION_KEYS)
  assert.deepEqual(r.picked, {})
  assert.deepEqual(r.dropped, ['dropZone'])
})

test('chatPropsOf: the defaults - Markdown on, saved chats on, theme auto, the composer', () => {
  const { props, dropped } = chatPropsOf({}, md)
  assert.deepEqual(props, {
    theme: 'auto',
    motion: 'auto',
    skin: 'default',
    renderContent: 'MD',
    renderFileContent: 'MDFILE',
    history: true,
    composer: {},
  })
  assert.deepEqual(dropped, [])
})

test('chatPropsOf: markdown false draws plain text; history false; composer false hides it', () => {
  const { props } = chatPropsOf({ markdown: false, history: false, composer: false }, md)
  assert.equal(props.renderContent, undefined)
  assert.equal(props.renderFileContent, undefined)
  assert.equal(props.history, false)
  assert.equal(props.composer, false)
})

test('chatPropsOf: title, theme, files; the placeholder attribute wins over composer.placeholder', () => {
  const files = { vfs: true }
  const { props, dropped } = chatPropsOf(
    {
      title: 'Help',
      theme: 'dark',
      files,
      placeholder: 'Ask',
      composer: { placeholder: 'other', longText: { maxInputChars: 10 }, toolbarExtra: 'x' },
      options: { showUsage: false, renderApp: () => null },
    },
    md,
  )
  assert.equal(props.title, 'Help')
  assert.equal(props.theme, 'dark')
  assert.equal(props.motion, 'auto')
  assert.equal(props.files, files)
  assert.equal(props.showUsage, false)
  assert.equal(props.renderApp, undefined)
  assert.deepEqual(props.composer, { placeholder: 'Ask', longText: { maxInputChars: 10 } })
  assert.deepEqual(dropped.sort(), ['composer.toolbarExtra', 'options.renderApp'])
})

test('chatPropsOf: an option cannot turn Markdown back off or replace the theme', () => {
  const { props } = chatPropsOf(
    { theme: 'light', options: { theme: 'dark', renderContent: 1 } },
    md,
  )
  assert.equal(props.theme, 'light')
  assert.equal(props.renderContent, 'MD')
})

test('chatPropsOf remote: text only, no saved chats, no consent chip, no context meter, no "Always allow" - unless the page says so', () => {
  const { props } = chatPropsOf({ remote: true }, md)
  assert.equal(props.textOnly, true)
  assert.equal(props.history, false)
  assert.equal(props.showApprovalMode, false)
  assert.equal(props.showContext, false)
  assert.equal(props.allowRemember, false)
  const given = chatPropsOf(
    { remote: true, history: true, options: { showContext: true, textOnly: false } },
    md,
  ).props
  assert.equal(given.history, true)
  assert.equal(given.showContext, true)
  assert.equal(given.textOnly, false)
  // The `text-only` attribute / property wins over options.
  assert.equal(chatPropsOf({ remote: true, textOnly: false }, md).props.textOnly, false)
  // A local agent: as before, unless asked.
  assert.equal(chatPropsOf({}, md).props.textOnly, undefined)
  assert.equal(chatPropsOf({ textOnly: true }, md).props.textOnly, true)
  assert.deepEqual(pickOptions({ textOnly: true }, COMPOSER_OPTION_KEYS).picked, { textOnly: true })
  assert.ok(CHAT_OPTION_KEYS.includes('allowRemember'))
})

test('guard parseBackend: http(s) only, resolved against the page; no credentials in the URL', () => {
  assert.equal(parseBackend('https://gw.example.com/agent/'), 'https://gw.example.com/agent')
  assert.equal(
    parseBackend('/agent', 'https://site.example.com/page'),
    'https://site.example.com/agent',
  )
  assert.equal(parseBackend(' http://127.0.0.1:8080 '), 'http://127.0.0.1:8080')
  assert.equal(parseBackend('javascript:alert(1)'), undefined)
  assert.equal(parseBackend('data:text/plain,x'), undefined)
  assert.equal(parseBackend('https://user:pass@gw.example.com'), undefined)
  assert.equal(parseBackend(''), undefined)
  assert.equal(parseBackend(42), undefined)
  assert.equal(parseBackend('/agent'), undefined)
})

test('parseCredentials and parseSessionId: the known words / the gateway id shape only', () => {
  assert.equal(parseCredentials('INCLUDE'), 'include')
  assert.equal(parseCredentials('same-origin'), 'same-origin')
  assert.equal(parseCredentials('omit'), 'omit')
  assert.equal(parseCredentials('always'), undefined)
  assert.equal(parseSessionId(' 3f2a-b_9 '), '3f2a-b_9')
  assert.equal(parseSessionId('a/b'), undefined)
  assert.equal(parseSessionId('x'.repeat(65)), undefined)
  assert.equal(parseSessionId(''), undefined)
})

test('parseSessionPersist: tab | browser only', () => {
  assert.equal(parseSessionPersist('tab'), 'tab')
  assert.equal(parseSessionPersist(' BROWSER '), 'browser')
  assert.equal(parseSessionPersist('local'), undefined)
  assert.equal(parseSessionPersist(''), undefined)
  assert.equal(parseSessionPersist(null), undefined)
  assert.equal(parseSessionPersist(1), undefined)
})

test('sessionOfStorageChange: only the kept key; a removal, a clear or a non-id is no session', () => {
  // Another key: not ours.
  assert.equal(sessionOfStorageChange({ key: 'other', newValue: 's-1' }, 'chat'), undefined)
  // Ours: the session another tab is on now.
  assert.deepEqual(sessionOfStorageChange({ key: 'chat', newValue: 's-1' }, 'chat'), {
    sessionId: 's-1',
  })
  // Removed (a new chat in another tab): none.
  assert.deepEqual(sessionOfStorageChange({ key: 'chat', newValue: null }, 'chat'), {
    sessionId: undefined,
  })
  // The whole storage cleared: none.
  assert.deepEqual(sessionOfStorageChange({ key: null, newValue: null }, 'chat'), {
    sessionId: undefined,
  })
  // A value that is no session id (another script's): none, never sent to the gateway.
  assert.deepEqual(sessionOfStorageChange({ key: 'chat', newValue: '../x' }, 'chat'), {
    sessionId: undefined,
  })
})

test('composer: what "/new" does in a host with chats of its own passes through', () => {
  const onNewChat = () => undefined
  assert.deepEqual(pickOptions({ onNewChat, newChatDisabled: false }, COMPOSER_OPTION_KEYS), {
    picked: { onNewChat, newChatDisabled: false },
    dropped: [],
  })
})

test('composer: showCommands passes through', () => {
  assert.deepEqual(pickOptions({ showCommands: false }, COMPOSER_OPTION_KEYS).picked, {
    showCommands: false,
  })
})

test('guard parsePageContextAttribute: only the known switches, each true; empty = nothing shared', () => {
  assert.deepEqual(parsePageContextAttribute('path title, selection'), {
    options: { collect: { path: true, title: true, selection: true } },
    unknown: [],
  })
  assert.deepEqual(parsePageContextAttribute('path includeValues focus.value __proto__'), {
    options: { collect: { path: true } },
    unknown: ['includeValues', 'focus.value', '__proto__'],
  })
  assert.deepEqual(parsePageContextAttribute(''), { unknown: [] })
  assert.deepEqual(parsePageContextAttribute(null), { unknown: [] })
  // `focus` from the markup reads the element, never a field's value.
  assert.deepEqual(parsePageContextAttribute('focus').options, { collect: { focus: true } })
})

test('chatPropsOf: pageContext reaches the chat only when given; showPageContext is an option', () => {
  const md = { renderContent: 'c', renderFileContent: 'f' }
  assert.equal('pageContext' in chatPropsOf({}, md).props, false)
  const pageContext = { collect: { path: true } }
  assert.equal(chatPropsOf({ pageContext }, md).props.pageContext, pageContext)
  assert.equal(
    chatPropsOf({ options: { showPageContext: false } }, md).props.showPageContext,
    false,
  )
})

test('chatPropsOf: motion goes to the chat as given', () => {
  for (const motion of ['auto', 'reduced', 'none'] as const)
    assert.equal(chatPropsOf({ motion }, md).props.motion, motion)
})

test('chatPropsOf: the skin goes to the chat as given, a custom name too', () => {
  for (const skin of ['default', 'glass', 'ocean'])
    assert.equal(chatPropsOf({ skin }, md).props.skin, skin)
})

test('guard chatPropsOf preset: its id, theme and skin; the page’s theme / skin win; unknown is none', () => {
  // The preset alone: its theme and skin, its id passed on (`data-awr-preset`).
  const liquid = chatPropsOf({ preset: 'liquid' }, md).props
  assert.equal(liquid.preset, 'liquid')
  assert.equal(liquid.theme, 'dark')
  assert.equal(liquid.skin, 'glass')
  // What the page set wins, each on its own; the preset (its tokens) stays.
  const mine = chatPropsOf({ preset: 'liquid', theme: 'light', skin: 'default' }, md).props
  assert.equal(mine.preset, 'liquid')
  assert.equal(mine.theme, 'light')
  assert.equal(mine.skin, 'default')
  assert.equal(chatPropsOf({ preset: 'paper', theme: 'auto' }, md).props.theme, 'auto')
  // No preset, or one the chat does not know: as before.
  for (const preset of [undefined, 'nope' as never, '' as never]) {
    const props = chatPropsOf({ preset }, md).props
    assert.equal(props.preset, undefined)
    assert.equal(props.theme, 'auto')
    assert.equal(props.skin, 'default')
  }
})

test('the switches of several chats at once are options a page may set', () => {
  const answer = () => true
  const set = {
    showChatActivity: false,
    showCardChat: false,
    showStopAll: false,
    showRunRefusal: false,
    confirmDeleteAnswering: answer,
  }
  assert.deepEqual(pickOptions(set, CHAT_OPTION_KEYS), { picked: set, dropped: [] })
})

test('the Files panel, the missing chat’s note and the app-change lines are options a page may set', () => {
  const hostSettings = { entries: [], changeOf: () => undefined }
  const { props, dropped } = chatPropsOf(
    {
      options: {
        showFilesPanel: false,
        showChatNotHere: false,
        showHostChanges: false,
        hostSettings,
        // Nothing to show without `renderGraph`, which the element cannot take.
        showGraph: true,
      },
    },
    md,
  )
  assert.equal(props.showFilesPanel, false)
  assert.equal(props.showChatNotHere, false)
  assert.equal(props.showHostChanges, false)
  assert.equal(props.hostSettings, hostSettings)
  assert.equal('showGraph' in props, false)
  assert.deepEqual(dropped, ['options.showGraph'])
})
