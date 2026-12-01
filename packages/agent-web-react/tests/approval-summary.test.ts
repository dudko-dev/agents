// A tool's approval summary (the core's `summary`, `ApprovalView.summary`): the card shows it as
// plain text in place of the raw input - escaped, never markup.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ToolApprovalPrompt, type ApprovalView } from '../dist/index.js'

const approval = (patch: Partial<ApprovalView> = {}): ApprovalView => ({
  id: 'a1',
  name: 'git_commit',
  input: { message: 'Fix the retries\n\nBody line' },
  readOnly: false,
  status: 'pending',
  ...patch,
})

const card = (a: ApprovalView) =>
  renderToStaticMarkup(
    createElement(ToolApprovalPrompt, { approvals: [a], onApprove: () => {}, onDeny: () => {} }),
  )

test('the card shows a summary as text in place of the input; without one, the input as before', () => {
  const withSummary = card(
    approval({ summary: 'Commit to main:\n\nFix the retries\n\n<b>Body</b> line' }),
  )
  assert.match(withSummary, /class="awr-approval__input awr-approval__summary">Commit to main:\n/)
  assert.ok(withSummary.includes('&lt;b&gt;Body&lt;/b&gt; line'), 'escaped, never markup')
  assert.ok(!withSummary.includes('{&quot;message'), 'the raw input is not shown beside it')
  const plain = card(approval())
  assert.ok(!plain.includes('awr-approval__summary'))
  assert.match(plain, /class="awr-approval__input">\{&quot;message&quot;/)
})
