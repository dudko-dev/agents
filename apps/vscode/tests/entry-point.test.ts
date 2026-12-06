// Where the chat is found (`src/entry-point.ts`): the status bar entry and the first run.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  entryTooltip,
  shouldOpenOnFirstRun,
  shouldShowWhereHint,
  statusBarEntryShown,
  whereHintText,
} from '../src/entry-point.ts'

test('the status bar entry: on unless switched off', () => {
  assert.equal(statusBarEntryShown(undefined), true)
  assert.equal(statusBarEntryShown(true), true)
  assert.equal(statusBarEntryShown(false), false)
})

test('the chat opens by itself once after the install - never again, in a test run or on an update', () => {
  assert.equal(shouldOpenOnFirstRun(undefined, false, false), true)
  assert.equal(shouldOpenOnFirstRun(true, false, false), false)
  assert.equal(shouldOpenOnFirstRun(undefined, true, false), false)
  // An update: the chat was set up before the mark existed.
  assert.equal(shouldOpenOnFirstRun(undefined, false, true), false)
})

test('where the chat is: told once to someone who set it up before, never in a test run', () => {
  assert.equal(shouldShowWhereHint(undefined, false, false), true)
  assert.equal(shouldShowWhereHint(true, false, false), false)
  assert.equal(shouldShowWhereHint(undefined, true, false), false)
  // The chat opened by itself (a new install): no hint on top of it.
  assert.equal(shouldShowWhereHint(undefined, false, true), false)
  // The words name every way in, with this platform's keys.
  assert.match(whereHintText('darwin'), /Cmd\+Alt\+A/)
  assert.match(whereHintText('linux'), /Ctrl\+Alt\+A/)
  for (const way of [/Secondary Side Bar/, /status bar/, /top right of a file/])
    assert.match(whereHintText('win32'), way)
  assert.match(entryTooltip('win32'), /Ctrl\+Alt\+A.*Secondary Side Bar/)
})

test('the status bar entry names the model in use (the header has no model control)', () => {
  assert.match(
    entryTooltip('linux', { provider: 'anthropic', id: 'claude-x' }),
    /\nModel: Anthropic · claude-x$/,
  )
  // A local server: its model as the server names it.
  assert.match(
    entryTooltip('linux', { provider: 'openai-compatible', id: 'qwen3-coder:30b' }),
    /Model: .* · qwen3-coder:30b$/,
  )
  assert.match(
    entryTooltip('linux', { provider: 'openai', id: '' }),
    /Model: OpenAI · none chosen yet$/,
  )
  assert.match(entryTooltip('linux', { provider: '', id: '' }), /Model: none chosen yet$/)
  assert.match(entryTooltip('linux'), /Model: none chosen yet$/)
})

test('the chat is reachable from the editor title bar, the status bar and a key (package.json)', async () => {
  const { readFile } = await import('node:fs/promises')
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const c = pkg.contributes
  const editorTitle = c.menus['editor/title'] as {
    command: string
    when?: string
    group?: string
  }[]
  const button = editorTitle.find((m) => m.command === 'dudkoAgent.openChat')
  assert.ok(button, 'an editor title button')
  assert.match(String(button.group), /^navigation/)
  assert.equal(button.when, 'config.dudkoAgent.editorButton')
  const open = c.commands.find((x: { command: string }) => x.command === 'dudkoAgent.openChat')
  assert.deepEqual(Object.keys(open.icon).sort(), ['dark', 'light'])
  const setting = c.configuration
    .flatMap((g: { properties: Record<string, { default?: unknown }> }) =>
      Object.entries(g.properties),
    )
    .find(([k]: [string]) => k === 'dudkoAgent.editorButton')
  assert.equal(setting?.[1].default, true)
  assert.ok(c.keybindings.some((k: { command: string }) => k.command === 'dudkoAgent.openChat'))
  // Both icons ship in the .vsix.
  const ignore = await readFile(new URL('../.vscodeignore', import.meta.url), 'utf8')
  for (const icon of Object.values(open.icon)) assert.match(ignore, new RegExp(`!${icon}`))
})
