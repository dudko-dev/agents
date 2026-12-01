// What a command line may be (`src/tools/command-policy.ts`) - each guard with a mutation check:
// one plain line (the card shows exactly what runs), deny rules read widely, no `git push`, never
// the agent's own settings, the person's exact list exact.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  COMMAND_LIMITS,
  CommandRefusedError,
  checkCommandLine,
  commandWords,
  deniedNames,
  exactlyAllowed,
  matchesCommandPattern,
  refuseCommand,
} from '../src/tools/command-policy.ts'

test('guard: one plain line - control, invisible and bidirectional characters refused', () => {
  assert.equal(checkCommandLine('  npm test  '), 'npm test')
  for (const bad of [
    'echo a\nrm -rf x',
    'echo a\rrm -rf x',
    'echo a\trm',
    'echo \u0000',
    'echo \u001b[2Jhidden',
    // Shown as "echo safe" read right to left; runs something else.
    'echo ‮safe',
    'echo a​b',
    'ls rm',
    'echo ﻿x',
    'echo \u{E0041}',
    'echo ⁦x⁩',
  ]) {
    assert.throws(() => checkCommandLine(bad), CommandRefusedError, JSON.stringify(bad))
  }
  assert.throws(() => checkCommandLine(''), /empty/)
  assert.throws(() => checkCommandLine(42), /text/)
  assert.throws(() => checkCommandLine('x'.repeat(COMMAND_LIMITS.commandChars + 1)), /longer/)
  // Unicode that reads as it runs is fine.
  assert.equal(checkCommandLine('echo "héllo — 世界"'), 'echo "héllo — 世界"')
})

test('the words of a line: quotes out, cut at every operator and substitution', () => {
  assert.deepEqual(commandWords(`a && "rm" -rf 'x'; b|c $(d e) \`f\` (g) {h} >i <j`), [
    'a',
    'rm',
    '-rf',
    'x',
    'b',
    'c',
    'd',
    'e',
    'f',
    'g',
    'h',
    'i',
    'j',
  ])
})

test('guard: a deny rule holds however the command is wrapped (read widely)', () => {
  const rm = 'rm:*'
  for (const line of [
    'rm -rf build',
    'npm test && rm -rf build',
    'npm test;rm -rf build',
    'npm test || rm x',
    'echo x | rm y',
    '"rm" -rf build',
    "'rm' -rf build",
    'r\\m -rf build',
    "bash -c 'rm -rf build'",
    'sh -c "cd x && rm y"',
    'echo $(rm y)',
    'echo `rm y`',
    '(rm y)',
    'sudo rm y',
    'FOO=1 rm y',
    'xargs rm < list',
    'env rm y',
  ]) {
    assert.ok(matchesCommandPattern(line, rm), line)
    assert.throws(() => refuseCommand(line, [rm]), /deny rule/, line)
  }
  // Words, not substrings: `rmdir` is not `rm`.
  assert.equal(matchesCommandPattern('rmdir x', rm), false)
  // A rule of several words: consecutive, anywhere.
  assert.ok(matchesCommandPattern('cd x && npm run deploy -- --prod', 'npm run deploy:*'))
  assert.equal(matchesCommandPattern('npm run build', 'npm run deploy:*'), false)
  // An exact rule (no :*) is read as a prefix too: its words, then anything.
  assert.ok(matchesCommandPattern('npm publish --tag next', 'npm publish'))
  // A word ending in * is a prefix of a word.
  assert.ok(matchesCommandPattern('docker-compose up', 'docker*'))
  // `*` alone: every line.
  assert.ok(matchesCommandPattern('ls', '*'))
  assert.doesNotThrow(() => refuseCommand('npm test', ['rm:*', 'curl:*']))
})

test('guard: git push never runs as a command, in any form', () => {
  for (const line of [
    'git push',
    'git push --force origin main',
    'git -C sub push',
    'git --no-pager push',
    'npm test && git push',
    "sh -c 'git push'",
    '/usr/bin/git push',
    '"git" "push"',
  ]) {
    assert.throws(() => refuseCommand(line, []), /git_push/, line)
  }
  assert.doesNotThrow(() => refuseCommand('git status', []))
  assert.doesNotThrow(() => refuseCommand('git log --oneline', []))
})

test("guard: a command never touches the agent's permissions (.claude/settings*.json)", () => {
  for (const line of [
    'echo {} > .claude/settings.json',
    'rm .claude/settings.local.json',
    'cp x "./.claude/settings.json"',
    'cat .claude\\settings.json',
    'sed -i s/deny// ~/.claude/settings.json',
  ]) {
    assert.throws(() => refuseCommand(line, []), /permissions/, line)
  }
  assert.doesNotThrow(() => refuseCommand('cat .claude/skills/x/SKILL.md', []))
})

test('the deny list named in a line is found (the card warns about it)', () => {
  const deny = ['.env*', '*.pem', 'id_*', 'config/secrets/**']
  assert.deepEqual(deniedNames('cat .env', deny), ['.env'])
  assert.deepEqual(deniedNames('cat ./config/.env.local && ls', deny), ['config/.env.local'])
  assert.deepEqual(deniedNames('openssl x --in=server.pem', deny), ['server.pem'])
  assert.deepEqual(deniedNames('cat config/secrets/a.json', deny), ['config/secrets/a.json'])
  assert.deepEqual(deniedNames('npm test', deny), [])
})

test("guard: the person's list is matched exactly - the whole line", () => {
  const allowed = ['npm test', 'pnpm lint']
  assert.equal(exactlyAllowed('npm test', allowed), true)
  assert.equal(exactlyAllowed('npm test -- --grep x', allowed), false)
  assert.equal(exactlyAllowed('npm test && rm -rf /', allowed), false)
  assert.equal(exactlyAllowed('npm  test', allowed), false)
  assert.equal(exactlyAllowed('NPM TEST', allowed), false)
  assert.equal(exactlyAllowed('npm test', ['npm *', '*']), false)
  assert.equal(exactlyAllowed('', ['']), false)
  assert.equal(exactlyAllowed('x', [42, null]), false)
})
