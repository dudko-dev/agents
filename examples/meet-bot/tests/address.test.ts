import assert from 'node:assert/strict'
import test from 'node:test'
import { ACT_WITHIN_MS, createAddress, namesIt } from '../src/address.ts'

test('a name is heard as speech recognition writes it, in several languages', () => {
  for (const [name, ...heard] of [
    [
      'Jarvis',
      'Jarvis, what time is it?',
      'hey jervis',
      'Dzharvis?',
      'Джарвис, найди письмо',
      'Jarwis, bitte',
      'Ярвис, привет',
      'jar vis, dime',
      'Τζάρβις',
    ],
    ['Nova', 'so, Nova, tell us', 'Нова, что у нас завтра?', 'Nòva, senti', 'Nova!'],
    ['Agatha', 'Agata, kannst du', 'Агата, поищи', 'agathe', 'Ágata, por favor', 'Αγάθα, βρες'],
    ['Max Power', 'maxpower start', 'Max Pauer, hilf', 'Макс Пауер, привет', 'max power?'],
    ['小助手', '小助手，明天有什么会？'],
    ['Anna', 'Ana, start', 'Анна?'],
    ['Max', 'Макс, привет'],
    ['Ada', 'ADA, stop', 'Ада, привет'],
  ] as const) {
    if (name === 'Jarvis') {
      // Greek writes the sound with two letters of its own: that is what `alsoHeardAs` is for.
      assert.equal(namesIt('Τζάρβις', [name]), false)
      assert.equal(namesIt('Τζάρβις, έλα', [name, 'Τζάρβις']), true)
    }
    for (const text of heard)
      if (text !== 'Τζάρβις') assert.ok(namesIt(text, [name]), `${name}: ${text}`)
  }
})

test('guard: talk without the name is not addressed', () => {
  for (const [name, ...others] of [
    ['Jarvis', 'the service is down', 'Travis will do it', 'сервис не работает', '', '...'],
    [
      'Nova',
      'no, a new one',
      'we do not know over there',
      'новая версия готова',
      'move it now',
      'новый план',
      'новы',
      'это ново',
    ],
    ['Agatha', 'a gateway', 'again and again', 'агентство ответило'],
    ['Max Power', 'the maximum power', 'Max, are you there?'],
    ['Al', 'all of us'],
    ['Max', 'mix it', 'the maximum'],
    ['Vera', 'very good', 'вере скажи'],
    ['Anna', 'on a day', 'there is an a in it'],
    ['Ada', 'add a line', 'надо', 'a day later', 'data'],
  ] as const)
    for (const text of others) assert.ok(!namesIt(text, [name]), `${name}: ${text}`)
  assert.equal(namesIt('anything', ['...']), false)
})

test('guard: only its name, or the exchange after its own words, makes an utterance the bot’s', () => {
  const address = createAddress({ names: ['Nova'], exchangeMs: 8000 })
  const said = (id: string, text: string, at: number, end = at + 1000): boolean => {
    address.began(id, at)
    return address.isForBot(id, text, end)
  }
  assert.equal(said('1', 'let us begin', 1000), false)
  assert.equal(said('2', 'Nova, what is next?', 3000), true)
  assert.equal(said('3', 'and then lunch', 5000), false)
  address.speaking(true, 10_000, true)
  assert.equal(said('4', 'wait', 11_000), true, 'over its own words')
  address.speaking(false, 13_000, true)
  assert.equal(said('5', 'and on Friday?', 21_000, 30_000), true, 'begun in time')
  assert.equal(said('6', 'and on Monday?', 21_001), false, 'too late')
  // A greeting opens nothing.
  address.speaking(true, 40_000, false)
  assert.equal(said('7', 'who is that?', 41_000), false)
  address.speaking(false, 42_000, false)
  assert.equal(said('8', 'hello', 43_000), false)
  // Words whose beginning was never told of.
  assert.equal(address.isForBot('9', 'hello', 14_000), false)
})

test('guard: something is started only soon after it was asked for', () => {
  const address = createAddress({ names: ['Nova'], exchangeMs: 8000 })
  assert.equal(address.mayAct(0), false)
  address.began('1', 0)
  address.isForBot('1', 'let us send it', 1000)
  assert.equal(address.mayAct(1000), false)
  address.began('2', 2000)
  address.isForBot('2', 'Nova, send it', 3000)
  assert.equal(address.mayAct(3000 + ACT_WITHIN_MS), true)
  assert.equal(address.mayAct(3001 + ACT_WITHIN_MS), false)
})
