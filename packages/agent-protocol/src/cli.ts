#!/usr/bin/env node
// The package's command: `agent-protocol <gateway | storage | core> [options]`.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { commandExit, coreCommand, gatewayCommand, storageCommand } from './commands.ts'
import { PACKAGE_ROOT } from './package-root.ts'

const HELP = `agent-protocol - conformance runners of the agent protocol

Usage:
  agent-protocol gateway --gateway <url> --model <url>    a gateway's HTTP + SSE API
  agent-protocol storage [-- <command...>]                a storage backend
  agent-protocol core --harness "<command>"               an agent core

  agent-protocol <command> --help    the command's options
  agent-protocol --version           the package's version`

const [command, ...args] = process.argv.slice(2)

const run = async (): Promise<number> => {
  if (command === 'gateway') return gatewayCommand(args)
  if (command === 'storage') return storageCommand(args)
  if (command === 'core') return coreCommand(args)
  if (command === '--version' || command === '-V') {
    const manifest = readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')
    console.log((JSON.parse(manifest) as { version: string }).version)
    return 0
  }
  if (command === '--help' || command === '-h' || command === 'help') {
    console.log(HELP)
    return 0
  }
  console.error(`${command ? `no such command: ${command}\n\n` : ''}${HELP}`)
  return 2
}

commandExit(run())
