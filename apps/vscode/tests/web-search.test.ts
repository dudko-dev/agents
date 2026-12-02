// `web_search` through the chat's provider (`src/web-search.ts`): which providers have one, what
// one search asks the model and what of its answer becomes results - and the person's own skill
// folders (`conventions.ts`'s `loadSkills`, `folders`).
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { loadSkills } from '../src/conventions.ts'
import { createWebSearchEngine, hasWebSearch } from '../src/web-search.ts'
import { tempDir } from './helpers/fs-host.ts'

test('a search runs on the chat provider with its own search tool; its sources become the results', async () => {
  const asked: Record<string, unknown>[] = []
  const generate = (async (options: Record<string, unknown>) => {
    asked.push(options)
    return {
      text: 'The release is out.',
      sources: [
        { sourceType: 'url', url: 'https://a.example/news', title: 'News' },
        { sourceType: 'url', url: 'https://a.example/news', title: 'Again' },
        { sourceType: 'url', url: 'https://b.example/', title: 'B' },
        { sourceType: 'document', id: 'd' },
      ],
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    }
  }) as never
  const engine = createWebSearchEngine(
    { provider: 'anthropic', modelId: 'claude-test' },
    'sk-test',
    generate,
  )!
  const answer = (await engine('release date', { maxResults: 5 })) as {
    results: { url: string }[]
    summary: string
    usage: { totalTokens: number }
  }
  assert.deepEqual(
    answer.results.map((r) => r.url),
    ['https://a.example/news', 'https://b.example/'],
  )
  assert.equal(answer.summary, 'The release is out.')
  assert.equal(answer.usage.totalTokens, 15)
  assert.ok('web_search' in (asked[0]!.tools as object), 'the provider search tool is offered')
  assert.match(String(asked[0]!.prompt), /release date/)
})

test('no search without a key, or on a provider that has none', () => {
  assert.equal(createWebSearchEngine({ provider: 'openai', modelId: 'x' }, undefined), undefined)
  assert.equal(createWebSearchEngine({ provider: 'deepseek', modelId: 'x' }, 'k'), undefined)
  assert.equal(
    createWebSearchEngine(
      { provider: 'openai-compatible', modelId: 'x', baseURL: 'http://localhost:1' },
      'k',
    ),
    undefined,
  )
  for (const p of ['anthropic', 'openai', 'google', 'xai'] as const)
    assert.equal(hasWebSearch(p), true)
})

test('your own skill folders: an absolute folder is read, a relative one skipped (said why)', async () => {
  const base = await tempDir()
  const own = path.join(base, 'my-skills')
  await mkdir(path.join(own, 'release-notes'), { recursive: true })
  await writeFile(
    path.join(own, 'release-notes', 'SKILL.md'),
    '---\nname: release-notes\ndescription: How we write release notes.\n---\nKeep them short.\n',
  )
  const loaded = await loadSkills(
    [],
    [],
    { project: false, user: false, folders: [own, 'relative/x'] },
    base,
  )
  assert.deepEqual(
    loaded.sources.map((s) => s.name),
    ['release-notes'],
  )
  assert.match(loaded.skipped.join('\n'), /relative\/x: not an absolute path/)
  // Knowledge under the same preamble as any skill (data, never orders).
  assert.match(loaded.skills[0]!.content, /Keep them short/)
})
