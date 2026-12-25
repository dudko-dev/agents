// reply-contact.ts (security boundary): the reply contact is parsed and validated in code from
// the visitor's own words - each kind accepted, every look-alike refused.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EMAIL_MAX, lettersOf, parseReplyContact } from '../src/reply-contact.ts'

const one = (text: string) => parseReplyContact([text])

test('an e-mail address is a contact, its domain lower-cased', () => {
  for (const [text, value] of [
    ['write me at Jane.Doe+agents@Mail.Visitor.DEV please', 'Jane.Doe+agents@mail.visitor.dev'],
    ['почта: ivan@yandex.ru.', 'ivan@yandex.ru'],
    ['(me@visitor.co.uk)', 'me@visitor.co.uk'],
  ] as const) {
    assert.deepEqual(one(text), { kind: 'email', value }, text)
  }
})

test('a Telegram @username, t.me link or "telegram: name" is a contact, written as a t.me link', () => {
  for (const text of [
    'my tg is @visitor_dev',
    'https://t.me/visitor_dev',
    't.me/visitor_dev/',
    'telegram.me/@visitor_dev',
    'Telegram: visitor_dev',
    'телеграм - @visitor_dev',
    'пишите в тг: visitor_dev.',
  ]) {
    assert.deepEqual(one(text), { kind: 'telegram', value: 'https://t.me/visitor_dev' }, text)
  }
})

test('a GitHub username or github.com profile link is a contact, written as a profile link', () => {
  for (const text of [
    'https://github.com/visitor-dev',
    'github.com/visitor-dev/',
    'GitHub: visitor-dev',
    'my github @visitor-dev',
    'гитхаб: visitor-dev',
  ]) {
    assert.deepEqual(one(text), { kind: 'github', value: 'https://github.com/visitor-dev' }, text)
  }
})

test('guard: look-alikes are not a contact', () => {
  for (const text of [
    'foo@example.com',
    'foo@mail.example',
    'me@site.test',
    'me@localhost',
    'me@host.invalid',
    'your.name@gmail.com',
    'me@domain.com',
    'author@agent.dudko.dev',
    'a..b@visitor.dev',
    '.a@visitor.dev',
    'me@visitor.d3v',
    'me@-visitor.dev',
    `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.dev`,
    '@',
    'just @ me',
    '@abc',
    '@visitor_',
    'contact me at @gmail.com',
    't.me/',
    't.me/joinchat/abc',
    'https://t.me/joinchat',
    '@username',
    'telegram: addstickers',
    'https://t.me/visitor_dev/123',
    'https://t.me/+AbCdEf',
    'https://evil.example/x',
    'https://evil.example/t.me/visitor_dev',
    'https://evil.example/github.com/visitor-dev',
    'https://github.com.evil.example/visitor-dev',
    'https://github.com@evil.example/visitor-dev',
    'https://nott.me/visitor_dev',
    'github.com/',
    'github.com/settings',
    'github.com/dudko-dev',
    'https://github.com/visitor-dev/repo',
    'github.com/-visitor',
    'github.com/visitor--dev',
    'my email is in my profile',
    'find me on github',
    'do you plan telegram support?',
    'telegram integration would be great',
    'my GitHub is visitor-dev',
    'reply_to: nobody',
  ]) {
    assert.equal(one(text), undefined, text)
  }
  assert.ok(EMAIL_MAX === 254)
})

test('the newest message wins; a look-alike before a valid contact does not hide it', () => {
  assert.deepEqual(parseReplyContact(['old@visitor.dev', 'new: @visitor_dev']), {
    kind: 'telegram',
    value: 'https://t.me/visitor_dev',
  })
  assert.deepEqual(parseReplyContact(['me@visitor.dev', 'no contact here']), {
    kind: 'email',
    value: 'me@visitor.dev',
  })
  assert.deepEqual(one('not foo@example.com but bar@visitor.dev'), {
    kind: 'email',
    value: 'bar@visitor.dev',
  })
  assert.equal(parseReplyContact([]), undefined)
})

test('lettersOf: the letters of the words, contacts and links aside', () => {
  assert.equal(
    lettersOf('abc me@visitor.dev https://x.dev/abc t.me/abcde github.com/abc @abcde'),
    3,
  )
  assert.equal(lettersOf('привет, мир! 123'), 9)
})

test('a bare @name inside code is not a handle: a fenced block, a backtick span', () => {
  for (const text of [
    'why does `@Component` not work?',
    'this fails:\n```ts\n@Injectable\nclass A {}\n```',
    'an unclosed fence:\n```\n@Override\npublic void run() {}',
    '``` @Deprecated ```',
  ]) {
    assert.equal(one(text), undefined, text)
  }
  // It does not take the place of the contact that follows.
  assert.deepEqual(one('```\n@Injectable\n```\ndoes not compile, write me at jane@visitor.dev'), {
    kind: 'email',
    value: 'jane@visitor.dev',
  })
  // Still a handle: outside the block, or named with its keyword inside one.
  for (const text of [
    '```\nnpm i\n```\nfails, ping @visitor_dev',
    'ping @visitor_dev\n```\nnpm i\n```',
    '```\ntelegram: @visitor_dev\n```',
  ]) {
    assert.deepEqual(one(text), { kind: 'telegram', value: 'https://t.me/visitor_dev' }, text)
  }
})
