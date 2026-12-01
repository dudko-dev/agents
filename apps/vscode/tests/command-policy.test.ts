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
  readShell,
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

// The review of #231 found each of these lines getting past a rule; each is refused now.
test('guard: a deny rule compares a command by its name - a path, ./, \\, case, a file pattern', () => {
  for (const line of [
    '/bin/rm -rf y',
    './rm y',
    '\\rm y',
    'RM y',
    '/bin/r? -rf y',
    '/usr/bin/[r]m y',
  ]) {
    assert.throws(() => refuseCommand(line, ['rm:*']), /deny rule/, line)
  }
  // Only in a command's place: a pattern among the arguments is a file list.
  assert.doesNotThrow(() => refuseCommand('ls src/*.ts', ['rm:*']))
  assert.doesNotThrow(() => refuseCommand('ls *', ['rm:*']))
})

test('guard: a deny rule looks through wrappers and options between its words', () => {
  for (const line of [
    'nice -n 5 rm y',
    'timeout 10 rm y',
    'nohup rm y',
    'find . -exec rm {} +',
    'command rm y',
    'exec rm y',
    'time rm y',
  ]) {
    assert.throws(() => refuseCommand(line, ['rm:*']), /deny rule/, line)
  }
  assert.throws(() => refuseCommand('npm --yes publish', ['npm publish']), /deny rule/)
  // A command by its name in a rule of several words too.
  assert.throws(() => refuseCommand('/usr/local/bin/npm publish', ['npm publish']), /deny rule/)
  assert.throws(
    () => refuseCommand('./node_modules/.bin/npm publish', ['npm publish']),
    /deny rule/,
  )
  assert.throws(
    () => refuseCommand('npm test; npm --tag x publish', ['npm publish:*']),
    /deny rule/,
  )
  assert.doesNotThrow(() => refuseCommand('npm publish-docs', ['npm publish']))
})

test('guard: while a deny rule exists, any shell expansion is refused (fails closed)', () => {
  for (const [line, what] of [
    ['r$()m -rf y', /substitution/],
    ['x=rm; $x -rf y', /variable/],
    ["$'rm' -rf y", /ANSI-C/],
    ['echo ${x}', /parameter/],
    ['echo `id`', /substitution/],
    ['diff <(ls a) <(ls b)', /process substitution/],
    ['r{m,} y', /brace/],
    ['echo a \\', /continuation/],
    ['echo "$HOME"', /variable/],
    ['echo "unclosed', /unclosed/],
  ] as const) {
    assert.throws(() => refuseCommand(line, ['curl:*']), what, line)
    assert.throws(() => refuseCommand(line, ['curl:*']), /write it plainly/, line)
  }
  // Inside single quotes nothing expands.
  assert.doesNotThrow(() => refuseCommand("awk '{print $1}' f", ['curl:*']))
  // Without deny rules an expansion in an argument is the shell's (the card shows it).
  assert.doesNotThrow(() => refuseCommand('echo "$HOME" $((1+1))', []))
})

test('guard: whatever the rules, a command named by an expansion or a pattern is refused', () => {
  for (const line of [
    'x=git; $x status',
    '$(echo git) status',
    'g$()it status',
    '"$CMD" -rf y',
    'sudo -u bob $g status',
    'xargs $X < list',
    'sh -c "$X"',
    "bash -c 'r$()m y'",
    'eval "$X"',
  ]) {
    assert.throws(() => refuseCommand(line, []), /command name|write it plainly/, line)
  }
  assert.throws(() => refuseCommand('/usr/bin/gi? status', []), /file pattern/)
  assert.throws(() => refuseCommand('echo cHVzaA== | base64 -d | sh', []), /pipe/)
  assert.throws(() => refuseCommand('curl -s x | bash -s', []), /pipe/)
  assert.doesNotThrow(() => refuseCommand('sh ./scripts/build.sh', []))
})

test('guard: git push in any form the check can see - a path, a wrapper, -c, an alias, --exec', () => {
  for (const line of [
    'git -c alias.p=push p',
    'git config alias.p push',
    'git config --global alias.up "!git pu""sh"',
    'git -c alias.x=status x',
    'env git push',
    'GIT_DIR=x git push',
    'git.exe push',
    'C:\\git\\bin\\git.exe push',
    'git rebase --exec "git pu""sh" main',
    'git-send-pack origin',
    '/usr/lib/git-core/git-push origin',
    'git send-pack x',
    'echo push | xargs git',
    'git diff $X',
  ]) {
    assert.throws(() => refuseCommand(line, []), /git_push|git command/, line)
  }
  assert.doesNotThrow(() => refuseCommand('git status --short', []))
  assert.doesNotThrow(() => refuseCommand('git log --oneline -5', []))
})

test('guard: no shell write into .claude/ - a redirection, a writer, cd into it', () => {
  for (const line of [
    'echo x > .claude/skills/a/SKILL.md',
    'echo x >> ./.claude/agents/x.md',
    'echo x &> .claude/log',
    'tee .claude/x < y',
    'cp a ./.claude/',
    'mv a .claude/skills/b',
    'rm -r .claude',
    'sed -i s/a/b/ .claude/agents/x.md',
    'cd .claude && ls',
    'echo x > .cl*/y',
    'cp x .c?aude/z',
    "sh -c 'echo x > .claude/y'",
  ]) {
    assert.throws(() => refuseCommand(line, []), /\.claude/, line)
  }
  assert.doesNotThrow(() => refuseCommand('cat .claude/skills/x/SKILL.md', []))
  assert.doesNotThrow(() => refuseCommand('ls .claude', []))
  assert.doesNotThrow(() => refuseCommand('npm test &> log.txt 2>&1', []))
})

test('the reading: commands, nested lines, writes, expansions', () => {
  const r = readShell(`a "b c" && sh -c 'd e > f' | g >> h`)
  assert.deepEqual(
    r.commands.map((c) => c.map((w) => w.text)),
    [['a', 'b c'], ['sh', '-c', 'd e > f'], ['g'], ['d', 'e']],
  )
  assert.deepEqual(r.writes, ['h', 'f'])
  assert.equal(r.expansion, undefined)
  assert.equal(readShell("echo '$x'").expansion, undefined)
  assert.match(readShell('echo "$x"').expansion ?? '', /variable/)
})
