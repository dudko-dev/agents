// The suite runs twice (`test`): on the newest Angular, and with `--import ./helpers/angular-17.ts`
// on Angular 17, the floor of the peer range. This holds each run to the Angular it claims - an
// autoupdate that moved the `angular-core-17` alias to the newest major (#275) made the "Angular 17"
// run test the newest one twice, green.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { VERSION } from '@angular/core'
import { ANGULAR_MAJOR } from './helpers/angular.ts'

const expected = process.env.AGENT_WEB_ANGULAR_EXPECT_MAJOR

test('the angular-core-17 alias is Angular 17', () => {
  const require = createRequire(import.meta.url)
  const { version } = require('angular-core-17/package.json') as { version: string }
  assert.equal(version.split('.')[0], '17', `angular-core-17 resolves to ${version}`)
})

test(`@angular/core is the Angular this run is for (${expected ?? 'the newest'})`, () => {
  assert.equal(ANGULAR_MAJOR, Number(VERSION.major))
  if (expected) assert.equal(VERSION.major, expected, `Angular ${VERSION.full} in the 17 run`)
  else assert.ok(Number(VERSION.major) > 17, `Angular ${VERSION.full} in the newest run`)
})
