// Secrets from AWS Secrets Manager, read when the process starts: `<NAME>_SECRET_ID` names the
// secret (its name or ARN) whose value becomes `<NAME>`. That is how a Lambda function gets a
// secret without it being in the function's configuration (a Lambda variable is plain text to
// whoever may read the function); an ECS task can use the same variables or its task
// definition's `secrets` (which set `<NAME>` itself). The names are fixed: nothing else is looked
// up, whatever the environment says.
//
// Never in a local try: there the values come from `.env`, and nothing here calls AWS.
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager'
import { ConfigError, str, type Env } from './env.ts'

// The variables that may come from Secrets Manager.
export const SECRET_NAMES = [
  'GATEWAY_TOKENS',
  'AGENT_API_KEY',
  'AGENT_DECISION_API_KEY',
  'MCP_SERVERS',
] as const

// A secret's name or ARN.
const SECRET_ID = /^[A-Za-z0-9/_+=.@:-]{1,2048}$/

export type FetchSecret = (id: string) => Promise<string | undefined>

// The environment with every `<NAME>_SECRET_ID` read into `<NAME>`. `local`: SWARM_LOCAL - a
// secret id is then refused (a local process calls no AWS service).
export const resolveSecrets = async (
  env: Env,
  fetchSecret: FetchSecret,
  local: boolean,
): Promise<Env> => {
  const out: Env = { ...env }
  for (const name of SECRET_NAMES) {
    const id = str(env, `${name}_SECRET_ID`)
    if (id === undefined) continue
    if (local) {
      throw new ConfigError(
        `${name}_SECRET_ID names a secret in AWS Secrets Manager: not with SWARM_LOCAL=true (a local try calls no AWS service - set ${name} in .env)`,
      )
    }
    if (str(env, name) !== undefined || str(env, `${name}_FILE`) !== undefined) {
      throw new ConfigError(`set ${name}, ${name}_FILE or ${name}_SECRET_ID, not two of them`)
    }
    if (!SECRET_ID.test(id)) {
      throw new ConfigError(`${name}_SECRET_ID must be a secret's name or ARN`)
    }
    let value: string | undefined
    try {
      value = await fetchSecret(id)
    } catch (err) {
      // The kind of failure only (AccessDeniedException, ResourceNotFoundException): what the
      // service says beside it is not for a log line.
      const kind = err instanceof Error ? err.name : 'Error'
      throw new ConfigError(`${name}_SECRET_ID: the secret could not be read (${kind})`)
    }
    if (!value || !value.trim()) {
      throw new ConfigError(`${name}_SECRET_ID: the secret has no value yet (add a version)`)
    }
    out[name] = value.trim()
  }
  return out
}

export const needsSecrets = (env: Env): boolean =>
  SECRET_NAMES.some((name) => str(env, `${name}_SECRET_ID`) !== undefined)

// The real thing: one GetSecretValue per secret, as the process's own role.
export const secretsManagerFetch = (region: string): FetchSecret => {
  const client = new SecretsManagerClient({ region, maxAttempts: 3 })
  return async (id) => (await client.send(new GetSecretValueCommand({ SecretId: id }))).SecretString
}
