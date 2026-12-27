import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { pictureRule, systemInstruction } from '../src/agent/instructions.ts'
import { en, type MessageKey } from '../src/i18n/en.ts'
import {
  IMAGE_ASK_NOTE,
  IMAGE_LEAD,
  mediaMakerOf,
  readSendsKey,
  sttEngineKey,
} from '../src/ui/settings/media-wording.ts'

/**
 * What Settings → Images and → Voice say about money follows who does the work: a cloud
 * provider's key pays; the person's own server (`local:<id>`) and a model on this device do not.
 */

/** A catalog sentence (none of these has plural forms). */
const text = (key: MessageKey): string => {
  const value = en[key]
  assert.equal(typeof value, 'string', key)
  return value as string
}

const KEY_CLAIM = /your key|this key|key’s|key's/i

describe('who makes the pictures, as the words say it', () => {
  test('the maker of each choice in Settings → Images', () => {
    assert.equal(mediaMakerOf('google'), 'provider')
    assert.equal(mediaMakerOf('openai'), 'provider')
    assert.equal(mediaMakerOf('openrouter'), 'provider')
    assert.equal(mediaMakerOf('local:main'), 'server')
    assert.equal(mediaMakerOf('local:abc123'), 'server')
    assert.equal(mediaMakerOf('device'), 'device')
    assert.equal(mediaMakerOf(''), undefined)
  })

  test('a cloud provider: the lead and "Ask me" keep the key and its billing', () => {
    assert.equal(IMAGE_LEAD.provider, 'img.lead')
    assert.match(text(IMAGE_LEAD.provider), /paid for with your key/)
    assert.match(text(IMAGE_ASK_NOTE.provider), /this key’s image quota/)
  })

  test('your own server: it runs there, no key is billed', () => {
    const lead = text(IMAGE_LEAD.server)
    assert.match(lead, /your server, \{server\}/)
    assert.match(lead, /no provider bills/)
    assert.doesNotMatch(lead.replace('a key of yours', ''), KEY_CLAIM)
    assert.match(text(IMAGE_ASK_NOTE.server), /your server makes it/)
    assert.doesNotMatch(text(IMAGE_ASK_NOTE.server), KEY_CLAIM)
  })

  test('on this device: free, and offline once downloaded - no key', () => {
    const lead = text(IMAGE_LEAD.device)
    assert.match(lead, /\{model\} on this device/)
    assert.match(lead, /free, and offline once the model is downloaded/)
    assert.doesNotMatch(lead, KEY_CLAIM)
    assert.match(text(IMAGE_ASK_NOTE.device), /made on this device, free/)
    assert.doesNotMatch(text(IMAGE_ASK_NOTE.device), KEY_CLAIM)
  })

  test('nobody yet (images off): every way is named, the key only for a provider', () => {
    assert.match(text(IMAGE_LEAD.off), /connected provider \(each picture paid for with your key\)/)
    assert.match(text(IMAGE_LEAD.off), /your own server, or on this device/)
  })
})

describe('what the assistant is told about a picture, by its maker', () => {
  test('provider: the key and its quota; server: no key; device: free', () => {
    assert.match(pictureRule('ask', 'GPT Image', 'provider'), /with their key; it uses that key's/)
    const server = pictureRule('ask', 'z-image-turbo', 'server')
    assert.match(server, /on their own server; no provider's key pays for it/)
    assert.doesNotMatch(server, /with their key|key's image quota/)
    const device = pictureRule('ask', 'Janus-Pro-1B', 'device')
    assert.match(device, /made on this device/)
    assert.doesNotMatch(device, /with their key|key's image quota/)
  })

  test('the instruction carries the server rule, run-stable', () => {
    const at = () =>
      systemInstruction('ask', 'z-image-turbo', false, false, undefined, false, 'server')
    assert.equal(at(), at())
    assert.ok(at().includes(pictureRule('ask', 'z-image-turbo', 'server')))
    assert.ok(!at().includes('costs the user money each time'))
  })
})

describe('read aloud by a voice of a provider, or of your server', () => {
  test('a cloud provider: with your key; your server: no key', () => {
    assert.equal(readSendsKey('openai'), 'voice.readSends')
    assert.match(text(readSendsKey('openai')), /with your key/)
    assert.equal(readSendsKey('local:main'), 'voice.readSendsServer')
    assert.match(text(readSendsKey('local:main')), /your server, \{provider\}/)
    assert.doesNotMatch(text(readSendsKey('local:main')), KEY_CLAIM)
  })
})

describe('dictation through a provider, as "Recognised by" names it', () => {
  test('a cloud provider: with your key; your gateway: no key of a provider to name', () => {
    assert.equal(sttEngineKey('openai'), 'voice.engineProvider')
    assert.match(text(sttEngineKey('openai')), /with your key/)
    assert.equal(sttEngineKey('cloudflare-gateway'), 'voice.engineGateway')
    assert.match(text(sttEngineKey('cloudflare-gateway')), /Your Cloudflare AI Gateway/)
    assert.doesNotMatch(text(sttEngineKey('cloudflare-gateway')), KEY_CLAIM)
  })
})
