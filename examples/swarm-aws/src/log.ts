// The shared logger (`swarm-shared`: one JSON line per entry) with this process's stdout as its
// sink - what Cloud Logging collects from a container - behind the redaction filter (redact.ts):
// text from outside (an error, a message) is a FIELD, redacted and clipped, never the line.
import { createLogger as createJsonLogger, type ILogger, type LogLevel } from 'swarm-shared'
import { safeLogger } from './redact.ts'

export { errorMessage, isLogLevel, silentLogger, type ILogger, type LogLevel } from 'swarm-shared'

export const createLogger = (
  level: LogLevel,
  base: Record<string, unknown> = {},
  write: (line: string) => void = (line) => process.stdout.write(`${line}\n`),
): ILogger => safeLogger(createJsonLogger(level, base, write))
