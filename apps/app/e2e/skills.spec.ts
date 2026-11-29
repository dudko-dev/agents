import type { Page } from '@playwright/test'
import { rawZip } from '../tests/helpers/raw-zip.ts'
import { connectGoogle, mockGemini, plan, sidewaysScroll, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * The person's own skills, end to end: a Markdown file, a `.zip`, a `.skill` (the archives are
 * read by the app's own reader in the page), kept in IndexedDB, and given to the real agent -
 * whose planner call shows what the model is told of them.
 */
const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()

const SKILL = (name: string, description: string, body = 'Do it carefully.') =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\n${body}\n`

const openSkills = async (page: Page) => {
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Skills' }).click()
  await expect(page.getByRole('heading', { name: 'Skills', exact: true })).toBeVisible()
}
const choose = (page: Page, name: string, content: string | Uint8Array) =>
  page.getByTestId('skill-file').setInputFiles({
    name,
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(content),
  })
const skill = (page: Page, name: string) => page.locator(`[data-skill="${name}"]`)
const plannerOf = (calls: GeminiCall[], from = 0) =>
  calls.slice(from).find((c) => c.stage === 'planner')?.system ?? ''

test('a Markdown file becomes a skill: name and description confirmed, then the model is told of it; switched off, it is not', async ({
  page,
}) => {
  const { calls } = await mockGemini(page, (c) =>
    c.stage === 'planner' ? plan('Answer') : { text: 'Done.' },
  )
  await openSkills(page)
  // Built in: listed, each with a switch.
  for (const name of [
    'computing-with-run-js',
    'computing-with-sql',
    'working-with-files-and-documents',
  ])
    await expect(skill(page, name)).toBeVisible()
  await expect(page.getByText('You have not added any skills yet.')).toBeVisible()
  await expect(page.getByText('The app runs nothing from it')).toBeVisible()

  await choose(
    page,
    'Changelog Rules.md',
    '# How we write changelogs\n\nNewest first. One line each.\n',
  )
  const draft = page.getByTestId('skill-draft')
  await expect(draft.getByLabel('Name')).toHaveValue('changelog-rules')
  await expect(draft.getByLabel('When to use it')).toHaveValue('How we write changelogs')
  // A name that is not one: said, and nothing can be added.
  await draft.getByLabel('Name').fill('Changelog Rules')
  await expect(draft.getByRole('alert')).toContainText('lowercase Latin letters')
  await expect(page.getByRole('button', { name: 'Add', exact: true })).toBeDisabled()
  // A built-in skill's name is never taken over.
  await draft.getByLabel('Name').fill('computing-with-sql')
  await expect(draft.getByRole('alert')).toHaveText(
    'A built-in skill has this name. Choose another name.',
  )
  await draft.getByLabel('Name').fill('changelog')
  await draft.getByLabel('When to use it').fill('Use when writing or updating a changelog.')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(skill(page, 'changelog')).toContainText('Use when writing or updating a changelog.')
  await skill(page, 'changelog').getByRole('button', { name: 'View' }).click()
  await expect(skill(page, 'changelog').locator('pre')).toContainText(
    'Newest first. One line each.',
  )
  expect(await sidewaysScroll(page)).toBe(0)

  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await send(page, 'Write the changelog')
  await expect(answer(page)).toHaveText('Done.')
  // Progressive: the description is in the prompt, the body is not.
  expect(plannerOf(calls)).toContain('changelog: Use when writing or updating a changelog.')
  expect(plannerOf(calls)).toContain('- computing-with-sql:')
  expect(plannerOf(calls)).not.toContain('Newest first. One line each.')

  // A reload keeps it; switched off (with a built-in one), neither is told to the model.
  await page.reload()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Skills' }).click()
  await skill(page, 'changelog').getByRole('switch').uncheck()
  await skill(page, 'computing-with-sql').getByRole('switch').uncheck()
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  const before = calls.length
  await send(page, 'Again')
  await expect(answer(page)).toHaveText('Done.')
  expect(plannerOf(calls, before)).not.toContain('changelog:')
  expect(plannerOf(calls, before)).not.toContain('- computing-with-sql:')
  expect(plannerOf(calls, before)).toContain('- computing-with-run-js:')

  await page.getByRole('button', { name: 'Settings' }).click()
  page.once('dialog', (d) => void d.accept())
  await skill(page, 'changelog').getByRole('button', { name: 'Delete' }).click()
  await expect(skill(page, 'changelog')).toHaveCount(0)
  await expect(page.getByText('You have not added any skills yet.')).toBeVisible()
})

test('archives: a .zip of several skills and a .skill, their files kept as text; an existing skill is replaced only when asked', async ({
  page,
}) => {
  const { calls } = await mockGemini(page, (c) => {
    if (c.stage === 'planner') return plan('Read the form notes')
    if (c.stage !== 'executor') return { text: 'Done.' }
    return c.functionResponses.length === 0
      ? { call: { name: 'read_skill_file', args: { name: 'pdf-forms', path: 'scripts/fill.py' } } }
      : { text: 'Read.' }
  })
  await openSkills(page)
  await choose(
    page,
    'team-skills.zip',
    rawZip([
      { name: 'skills/pdf-forms/', mode: 0o040755 },
      { name: 'skills/pdf-forms/SKILL.md', content: SKILL('pdf-forms', 'Fill in PDF forms.') },
      { name: 'skills/pdf-forms/scripts/fill.py', content: 'print("a script is text here")\n' },
      { name: 'skills/pdf-forms/assets/logo.png', content: new Uint8Array([0x89, 0x50, 0, 1]) },
      {
        name: 'skills/pdf-forms/more.zip',
        content: rawZip([{ name: 'x/SKILL.md', content: 'x' }]),
      },
      { name: 'skills/tone/SKILL.md', content: SKILL('tone', 'How we sound.') },
      { name: '__MACOSX/skills/tone/._SKILL.md', content: 'junk' },
    ]),
  )
  const drafts = page.getByTestId('skill-draft')
  await expect(drafts).toHaveCount(2)
  await expect(drafts.nth(0).getByLabel('Name')).toHaveValue('pdf-forms')
  await expect(drafts.nth(0)).toContainText('Files: 1')
  await expect(drafts.nth(0)).toContainText('Left out (not text): 2')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(skill(page, 'pdf-forms')).toContainText('Files: 1')
  await expect(skill(page, 'tone')).toBeVisible()

  // Anthropic's .skill: the same archive, the skill's folder at its root. Same name: asked.
  await choose(
    page,
    'tone.skill',
    rawZip([{ name: 'tone/SKILL.md', content: SKILL('tone', 'How we sound, second edition.') }]),
  )
  const add = page.getByRole('button', { name: 'Add', exact: true })
  await expect(add).toBeDisabled()
  await page
    .getByRole('checkbox', { name: 'Replace the skill you already have with this name' })
    .check()
  await add.click()
  await expect(skill(page, 'tone')).toContainText('How we sound, second edition.')

  // The model can read a skill's script - as text, through the core's read_skill_file.
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await send(page, 'What does the fill script do?')
  await expect(answer(page)).toHaveText('Done.')
  const read = calls.flatMap((c) => c.functionResponses).find((r) => r.name === 'read_skill_file')
  expect(JSON.stringify(read)).toContain('a script is text here')
})

test('an archive that is not plain files is refused in words, and nothing of it is kept', async ({
  page,
}) => {
  await mockGemini(page)
  await openSkills(page)
  const md = { name: 's/SKILL.md', content: SKILL('s', 'A skill.') }
  const cases: [string, Uint8Array | string, RegExp][] = [
    [
      'traversal.zip',
      rawZip([md, { name: '../../evil.md', content: 'x' }]),
      /cannot be used.*\(\.\.\/\.\.\/evil\.md\)/,
    ],
    ['absolute.zip', rawZip([md, { name: '/etc/passwd', content: 'x' }]), /cannot be used/],
    ['backslash.zip', rawZip([md, { name: 's\\..\\evil.md', content: 'x' }]), /cannot be used/],
    [
      'link.zip',
      rawZip([md, { name: 's/link', content: '/etc/passwd', mode: 0o120777 }]),
      /cannot be used.*\(s\/link\)/,
    ],
    [
      'twice.zip',
      rawZip([md, { name: 's/a.md', content: '1' }, { name: 's/A.md', content: '2' }]),
      /cannot be used/,
    ],
    [
      'locked.zip',
      rawZip([md, { name: 's/a.md', content: 'x', flags: 0x0801 }]),
      /protected with a password/,
    ],
    [
      'lzma.zip',
      rawZip([md, { name: 's/a.md', content: 'x', method: 14, packed: new Uint8Array(4) }]),
      /compression this app cannot read/,
    ],
    [
      'bomb.zip',
      rawZip([md, { name: 's/zeros.txt', content: new Uint8Array(1024 * 1024) }]),
      /too large/,
    ],
    [
      'empty.zip',
      rawZip([{ name: 'README.md', content: 'no skill here' }]),
      /No SKILL\.md was found/,
    ],
    ['not-a.zip', 'this is not an archive at all', /not a ZIP archive/],
    ['notes.txt', 'plain', /Choose a \.md, \.zip or \.skill file/],
    ['bad.md', '---\nname: Bad Name\ndescription: x\n---\nbody', /lowercase Latin letters/],
  ]
  for (const [name, content, said] of cases) {
    await choose(page, name, content)
    await expect(page.locator('.settings .error'), name).toHaveText(said)
    await expect(page.getByTestId('skill-draft')).toHaveCount(0)
  }
  await expect(page.getByText('You have not added any skills yet.')).toBeVisible()
  expect(
    await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name)),
  ).not.toContain('evil')
  expect(await sidewaysScroll(page)).toBe(0)
})

test('the skills settings on a phone: 390 and 320 px, no sideways scroll, controls tall enough to touch', async ({
  page,
}) => {
  await mockGemini(page)
  await page.setViewportSize({ width: 390, height: 780 })
  await openSkills(page)
  await choose(
    page,
    'a.skill',
    rawZip([
      {
        name: 'a-skill-with-a-rather-long-name-for-a-phone/SKILL.md',
        content: SKILL(
          'a-skill-with-a-rather-long-name-for-a-phone',
          'A description long enough to wrap over several lines on a narrow screen, as real ones do.',
        ),
      },
    ]),
  )
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 780 })
    expect(await sidewaysScroll(page), `${width}px review`).toBe(0)
  }
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.locator('[data-skill^="a-skill"]').getByRole('button', { name: 'View' }).click()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 780 })
    expect(await sidewaysScroll(page), `${width}px`).toBe(0)
    const heights = await page
      .locator('.settings button:visible, .settings .switch')
      .evaluateAll((els) =>
        els.map((el) => ({
          what: `${el.className} ${(el.textContent ?? '').slice(0, 20)}`,
          height: el.getBoundingClientRect().height,
        })),
      )
    for (const h of heights) expect(h.height, `${width}px ${h.what}`).toBeGreaterThanOrEqual(40)
    // Each switch stays beside its name, on the right - a long name wraps, the switch does not.
    const rows = await page.locator('.prow__head:has(.switch)').evaluateAll((heads) =>
      heads.map((head) => {
        const name = head.querySelector('.prow__name')!.getBoundingClientRect()
        const sw = head.querySelector('.switch')!.getBoundingClientRect()
        const box = head.getBoundingClientRect()
        return {
          name: head.querySelector('.prow__name')!.textContent,
          besideName: sw.left >= name.right && sw.top < name.bottom,
          atRight: Math.abs(sw.right - box.right) <= 1,
        }
      }),
    )
    expect(rows.length).toBeGreaterThanOrEqual(4)
    for (const r of rows)
      expect(r, `${width}px ${r.name}`).toMatchObject({ besideName: true, atRight: true })
  }
})
