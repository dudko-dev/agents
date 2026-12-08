// What is deployed, checked as text (nothing here talks to AWS): the table Terraform makes is the
// table the code and its tests use, no file carries a secret's value, the worker can be invoked by
// nobody (no URL, no permission - only its queues, and only the swarm may send to them), control
// work has a consumer of its own, the roles hold what the code calls and no more, every variable
// set is one the configuration reads, the workflow holds no AWS credentials, and the Lambda
// package names nothing that is not on npm.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { AWS_RUNTIME_VARS, LAMBDA_MAX_MS, TURN_TIMEOUT_MAX_MS } from '../src/config.ts'
import { DEFAULT_TABLE, META_SK, SWEEP_INDEX } from '../src/dynamo.ts'
import { MAX_DELAY_SECONDS } from '../src/queue.ts'
import { SECRET_NAMES } from '../src/secrets.ts'
import { TABLE_SCHEMA } from './helpers/store.ts'
import { EXACT_VERSION, lambdaManifest, resolvedVersion } from '../scripts/lambda-manifest.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const TF = 'deploy/terraform'
const files = readdirSync(new URL(`../${TF}`, import.meta.url)).filter((f) => f.endsWith('.tf'))
const withoutComments = (text: string): string =>
  text
    .split('\n')
    .filter((l) => !/^\s*(#|\/\/)/.test(l))
    .join('\n')
const tf = Object.fromEntries(files.map((f) => [f, withoutComments(read(`${TF}/${f}`))]))
const terraform = Object.values(tf).join('\n')

// The body of `resource "<type>" "<name>" { ... }` (to its closing brace at the line's start).
const block = (kind: string, type: string, name: string): string => {
  const at = terraform.indexOf(`${kind} "${type}" "${name}" {`)
  assert.ok(at >= 0, `${kind} ${type}.${name}`)
  const end = terraform.indexOf('\n}', at)
  return terraform.slice(at, end)
}
const resourcesOf = (type: string): string[] =>
  [...terraform.matchAll(new RegExp(`resource "${type}" "([a-z_]+)" \\{`, 'g'))].map((m) => m[1]!)

const sources = readdirSync(new URL('../src', import.meta.url))
  .filter((f) => f.endsWith('.ts'))
  .map((f) => read(`src/${f}`))
  .join('\n')

test('the table Terraform makes is the table the code uses (and the tests make)', () => {
  const table = block('resource', 'aws_dynamodb_table', 'swarm')
  assert.match(table, /hash_key\s+= "pk"/)
  assert.match(table, /range_key\s+= "sk"/)
  assert.match(table, /billing_mode = "PAY_PER_REQUEST"/)
  // Every key attribute, with its type - the same list the tests create their tables from.
  const attributes = [...table.matchAll(/attribute \{\s*name = "(\w+)"\s*type = "(\w)"\s*\}/g)].map(
    (m) => ({ AttributeName: m[1], AttributeType: m[2] }),
  )
  assert.deepEqual(attributes, TABLE_SCHEMA.AttributeDefinitions)
  // The sweep's index: its name, its keys, keys only.
  const index = TABLE_SCHEMA.GlobalSecondaryIndexes[0]!
  assert.equal(index.IndexName, SWEEP_INDEX)
  assert.match(table, new RegExp(`global_secondary_index \\{\\s*name\\s+= "${SWEEP_INDEX}"`))
  assert.match(table, /projection_type = "KEYS_ONLY"/)
  const keys = [
    ...table.matchAll(/key_schema \{\s*attribute_name = "(\w+)"\s*key_type\s+= "(\w+)"/g),
  ]
  assert.deepEqual(
    keys.map((m) => ({ AttributeName: m[1], KeyType: m[2] })),
    index.KeySchema,
  )
  // The code writes those attributes, and the role may query that index.
  assert.match(sources, /sweep: sweepShardOf\(meta\.sessionId\), due:/)
  assert.match(terraform, new RegExp(`aws_dynamodb_table\\.swarm\\.arn\\}/index/${SWEEP_INDEX}"`))
  // TTL: the one attribute the leases and the limiter's buckets carry - never a session's items.
  assert.match(table, /ttl \{\s*attribute_name = "ttl"\s*enabled\s+= true/)
  assert.equal(
    [...sources.matchAll(/\bttl: (gcAt|Math\.ceil)\(/g)].length,
    3,
    'the lease (twice) and the bucket',
  )
  assert.equal(META_SK, 'meta')
  assert.match(read(`${TF}/variables.tf`), new RegExp(`default\\s+= "${DEFAULT_TABLE}"`))
  assert.match(table, /deletion_protection_enabled = var\.table_deletion_protection/)
})

test('no deployment file carries a secret: names and ARNs only, and no value ever in the state', () => {
  // Terraform makes the secrets EMPTY: a version would put the value in its state.
  assert.deepEqual(resourcesOf('aws_secretsmanager_secret').sort(), [
    'agent_api_key',
    'gateway_tokens',
  ])
  assert.doesNotMatch(terraform, /aws_secretsmanager_secret_version|secret_string|secret_binary/)
  assert.doesNotMatch(terraform, /random_password|aws_ssm_parameter/)
  // A function is told where its secret is, never what it is.
  for (const name of SECRET_NAMES) {
    assert.doesNotMatch(terraform, new RegExp(`\\b${name}\\s*=`), `${name} is set in Terraform`)
  }
  assert.match(
    terraform,
    /GATEWAY_TOKENS_SECRET_ID = aws_secretsmanager_secret\.gateway_tokens\.arn/,
  )
  assert.match(terraform, /AGENT_API_KEY_SECRET_ID = aws_secretsmanager_secret\.agent_api_key\.arn/)
  // A container gets it from Secrets Manager by ARN (`secrets`), never as an `environment` value.
  assert.match(
    terraform,
    /name = "GATEWAY_TOKENS", valueFrom = aws_secretsmanager_secret\.gateway_tokens\.arn/,
  )
  assert.match(
    terraform,
    /name = "AGENT_API_KEY", valueFrom = aws_secretsmanager_secret\.agent_api_key\.arn/,
  )
  // Only the names the app reads by id may be given as one.
  assert.match(terraform, /contains\(\["MCP_SERVERS", "AGENT_DECISION_API_KEY"\], name\)/)
  // No output is a secret's value.
  assert.doesNotMatch(tf['outputs.tf']!, /secret_string|\.value\b.*secret/)
  assert.match(tf['outputs.tf']!, /aws_secretsmanager_secret\.gateway_tokens\.name/)
  // Nothing that looks like a key or a token, anywhere under deploy/ or in the examples.
  const all = [
    ...files.map((f) => read(`${TF}/${f}`)),
    read(`${TF}/terraform.tfvars.example`),
    read('.env.example'),
    read('Dockerfile'),
    read('../../.github/workflows/swarm-aws.yml'),
  ].join('\n')
  assert.doesNotMatch(all, /AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,}|-----BEGIN/)
  assert.doesNotMatch(all, /aws_secret_access_key|AWS_SECRET_ACCESS_KEY\s*[:=]\s*\S/i)
  assert.match(read('.env.example'), /^AGENT_API_KEY=$/m)
  assert.match(read('.env.example'), /^GATEWAY_TOKENS=change-me/m)
  // A tfvars file and a state are never committed.
  const ignored = read('.gitignore')
  for (const line of ['*.tfstate', '*.tfvars', '.env', '.terraform/']) {
    assert.ok(ignored.split('\n').includes(line), line)
  }
})

test('the worker can be invoked by NOBODY: no URL, no permission - its queues are its only way in', () => {
  // The only function with a URL, and the only one anybody is permitted to invoke: the gateway.
  assert.deepEqual(resourcesOf('aws_lambda_function').sort(), ['control', 'gateway', 'turns'])
  assert.deepEqual(resourcesOf('aws_lambda_function_url'), ['gateway'])
  const permissions = resourcesOf('aws_lambda_permission')
  assert.deepEqual(permissions.sort(), ['gateway_url', 'gateway_url_invoke'])
  for (const name of permissions) {
    const p = block('resource', 'aws_lambda_permission', name)
    assert.match(p, /function_name\s+= aws_lambda_function\.gateway\[0\]\.function_name/)
    assert.match(p, /count = local\.deploy_lambda_gw && var\.gateway_public \? 1 : 0/)
  }
  assert.doesNotMatch(terraform, /aws_lambda_function\.(turns|control)\[0\]\.function_name/)
  // No API in front of anything, no other trigger.
  assert.doesNotMatch(
    terraform,
    /aws_api_gateway|aws_apigatewayv2|aws_lambda_alias|aws_sns_|aws_cloudwatch_event_target/,
  )
  // Its functions are fed by their queues, each by its own.
  const turns = block('resource', 'aws_lambda_event_source_mapping', 'turns')
  const control = block('resource', 'aws_lambda_event_source_mapping', 'control')
  assert.match(turns, /event_source_arn = aws_sqs_queue\.turns\.arn/)
  assert.match(turns, /function_name\s+= aws_lambda_function\.turns\[0\]\.arn/)
  assert.match(control, /event_source_arn\s+= aws_sqs_queue\.control\.arn/)
  assert.match(control, /function_name\s+= aws_lambda_function\.control\[0\]\.arn/)
  for (const mapping of [turns, control]) {
    // Without this, one message that is to come back would bring its whole batch back.
    assert.match(mapping, /function_response_types = \["ReportBatchItemFailures"\]/)
    assert.match(mapping, /scaling_config \{\s*maximum_concurrency = var\.worker_scaling\./)
  }
  assert.match(turns, /batch_size = 1\b/, 'one attempt per invocation')
  // Review M3: a batch is answered when all of it is done - a sweep must not hold timers.
  assert.match(control, /batch_size\s+= 1\b/, 'one control message per invocation')
  // Review M4: every function's concurrency is reserved by default - open event streams cannot
  // take the worker's, and the gateway's share caps them.
  const reserved = (name: string, cap: string): void =>
    assert.match(
      block('resource', 'aws_lambda_function', name),
      new RegExp(
        `reserved_concurrent_executions = var\\.reserve_concurrency \\? var\\.${cap.replaceAll('.', '\\.')} : -1`,
      ),
      name,
    )
  reserved('gateway', 'gateway_scaling.max_concurrency')
  reserved('turns', 'worker_scaling.max_turns')
  reserved('control', 'worker_scaling.max_control')
  const reserve = terraform.slice(terraform.indexOf('variable "reserve_concurrency" {'))
  assert.match(reserve.slice(0, reserve.indexOf('\n}')), /default\s+= true/, 'reserved by default')
  const gateway = terraform.slice(terraform.indexOf('variable "gateway_scaling" {'))
  assert.match(gateway.slice(0, gateway.indexOf('\n}')), /max_concurrency = [1-9]\d*/)
  // The sweep comes the same way: a message on the control queue - it invokes nothing.
  const sweep = block('resource', 'aws_scheduler_schedule', 'sweep')
  assert.match(sweep, /arn\s+= aws_sqs_queue\.control\.arn/)
  assert.match(sweep, /input\s+= jsonencode\(\{ task = "sweep" \}\)/)
  // A container worker: nothing in.
  assert.deepEqual(
    resourcesOf('aws_vpc_security_group_ingress_rule').sort(),
    ['balancer', 'gateway'],
    'no rule lets anything in to the worker',
  )
  const workerTask = block('resource', 'aws_ecs_task_definition', 'worker')
  assert.doesNotMatch(workerTask, /portMappings/)
  assert.doesNotMatch(block('resource', 'aws_ecs_service', 'worker'), /load_balancer/)
})

test('only the swarm may put a message on a queue; only the worker may take one; nothing in clear', () => {
  const policy = block('data', 'aws_iam_policy_document', 'queue')
  // Review L5: an operator's role may be named, to move messages back from a dead-letter queue.
  assert.match(
    policy,
    /turns\s+= \{ arn = aws_sqs_queue\.turns\.arn, senders = concat\(\[aws_iam_role\.gateway\.arn, aws_iam_role\.worker\.arn\], var\.operator_role_arns\) \}/,
  )
  assert.match(
    policy,
    /control = \{ arn = aws_sqs_queue\.control\.arn, senders = concat\(\[aws_iam_role\.gateway\.arn, aws_iam_role\.worker\.arn, aws_iam_role\.scheduler\.arn\], var\.operator_role_arns\) \}/,
  )
  const operators = terraform.slice(terraform.indexOf('variable "operator_role_arns" {'))
  assert.match(
    operators.slice(0, operators.indexOf('\n}')),
    /default\s+= \[\]/,
    'nobody by default',
  )
  // The dead-letter queues: nothing in clear either.
  const dlq = block('data', 'aws_iam_policy_document', 'dlq')
  assert.match(dlq, /variable = "aws:SecureTransport"\s+values\s+= \["false"\]/)
  assert.equal(dlq.match(/effect\s+= "Allow"/g), null)
  for (const queue of ['turns_dlq', 'control_dlq']) {
    assert.match(
      block('resource', 'aws_sqs_queue_policy', queue),
      new RegExp(`policy\\s+= data\\.aws_iam_policy_document\\.dlq\\["${queue}"\\]\\.json`),
    )
  }
  assert.match(policy, /effect\s+= "Deny"\s+actions\s+= \["sqs:SendMessage"\]/)
  assert.match(
    policy,
    /test\s+= "ArnNotEquals"\s+variable = "aws:PrincipalArn"\s+values\s+= each\.value\.senders/,
  )
  assert.match(
    policy,
    /actions\s+= \["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility", "sqs:PurgeQueue"\]/,
  )
  assert.match(policy, /values\s+= \[aws_iam_role\.worker\.arn\]/)
  assert.match(policy, /variable = "aws:SecureTransport"\s+values\s+= \["false"\]/)
  assert.equal(policy.match(/effect\s+= "Allow"/g), null, 'a queue policy that only ever refuses')
  for (const queue of ['turns', 'control']) {
    assert.match(
      block('resource', 'aws_sqs_queue_policy', queue),
      new RegExp(`policy\\s+= data\\.aws_iam_policy_document\\.queue\\["${queue}"\\]\\.json`),
    )
  }
  // The schedule's role: one message on ONE queue - never the attempts' queue, never a function.
  const scheduler = block('data', 'aws_iam_policy_document', 'scheduler')
  assert.match(
    scheduler,
    /actions\s+= \["sqs:SendMessage"\]\s+resources = \[aws_sqs_queue\.control\.arn\]/,
  )
  assert.doesNotMatch(scheduler, /turns|lambda:/)
})

// Lesson 4: control work is never starved by attempts.
test('control work has a queue, a consumer and a concurrency of its own', () => {
  assert.deepEqual(resourcesOf('aws_sqs_queue').sort(), [
    'control',
    'control_dlq',
    'turns',
    'turns_dlq',
  ])
  // Two functions (the same code): each mapping's concurrency is its own.
  assert.match(
    block('resource', 'aws_lambda_event_source_mapping', 'turns'),
    /maximum_concurrency = var\.worker_scaling\.max_turns/,
  )
  assert.match(
    block('resource', 'aws_lambda_event_source_mapping', 'control'),
    /maximum_concurrency = var\.worker_scaling\.max_control/,
  )
  assert.match(block('resource', 'aws_lambda_function', 'control'), /handler\s+= "worker\.handler"/)
  assert.match(block('resource', 'aws_lambda_function', 'turns'), /handler\s+= "worker\.handler"/)
  // A container: slots of each kind.
  const task = block('resource', 'aws_ecs_task_definition', 'worker')
  assert.match(
    task,
    /WORKER_MAX_CONCURRENT_TURNS = tostring\(var\.worker_scaling\.turns_per_task\)/,
  )
  assert.match(
    task,
    /WORKER_CONTROL_CONCURRENCY\s+= tostring\(var\.worker_scaling\.control_per_task\)/,
  )
})

test("a queue's messages stay hidden for as long as their invocation may run; a poison one ends in a dead-letter queue", () => {
  // Lambda refuses a mapping whose queue lets a message go sooner than the function may run.
  assert.match(terraform, /lambda_timeout_seconds = 900\b/)
  assert.equal(LAMBDA_MAX_MS, 900_000)
  assert.ok(TURN_TIMEOUT_MAX_MS.lambda < LAMBDA_MAX_MS)
  assert.match(
    terraform,
    /turns_visibility_seconds\s+= local\.worker_on_lambda \? local\.lambda_timeout_seconds \+ 30 : local\.container_visibility_seconds/,
  )
  assert.match(
    terraform,
    /control_visibility_seconds = local\.worker_on_lambda \? local\.control_timeout_seconds \+ 30 : local\.container_visibility_seconds/,
  )
  assert.match(
    block('resource', 'aws_lambda_function', 'turns'),
    /timeout\s+= local\.lambda_timeout_seconds/,
  )
  assert.match(
    block('resource', 'aws_lambda_function', 'control'),
    /timeout\s+= local\.control_timeout_seconds/,
  )
  // A container extends its message's visibility itself: what it is told is what the queue has.
  assert.match(
    terraform,
    /SQS_VISIBILITY_SECONDS\s+= tostring\(local\.container_visibility_seconds\)/,
  )
  for (const queue of ['turns', 'control']) {
    const q = block('resource', 'aws_sqs_queue', queue)
    assert.match(q, new RegExp(`deadLetterTargetArn = aws_sqs_queue\\.${queue}_dlq\\.arn`))
    assert.match(q, /maxReceiveCount\s+= var\.max_receive_count/)
    assert.doesNotMatch(q, /fifo_queue|delay_seconds/)
  }
  // A phase's attempts are the session's count: the queue's bound stays well above them.
  const max = /variable "max_receive_count" \{[^}]*default\s+= (\d+)/.exec(terraform)
  assert.ok(
    Number(max?.[1]) >= 10,
    'above TURN_MAX_ATTEMPTS (5), with room for deliveries told busy',
  )
  assert.equal(MAX_DELAY_SECONDS, 900)
})

test('the roles hold what the code calls and no more', () => {
  // DynamoDB: the item and query calls of src/dynamo.ts - no scan, no update, no administration.
  const actions = /table_actions = \[([^\]]*)\]/.exec(terraform)![1]!
  const granted = [...actions.matchAll(/"dynamodb:(\w+)"/g)].map((m) => m[1]!).sort()
  assert.deepEqual(granted, [
    'BatchGetItem',
    'BatchWriteItem',
    'ConditionCheckItem',
    'DeleteItem',
    'GetItem',
    'PutItem',
    'Query',
  ])
  // ...which is what the client is asked for (a transaction is its puts, deletes and checks).
  const dynamo = read('src/dynamo.ts')
  const commands = [...dynamo.matchAll(/new (\w+)Command\(/g)].map((m) => m[1]!)
  assert.deepEqual([...new Set(commands)].sort(), [
    'BatchGetItem',
    'BatchWriteItem',
    'DeleteItem',
    'GetItem',
    'PutItem',
    'Query',
    'TransactWriteItems',
  ])
  assert.doesNotMatch(
    sources,
    /ScanCommand|UpdateItemCommand|CreateTableCommand|DeleteTableCommand/,
  )
  // SQS: what queue.ts, poller.ts and lambda.ts send.
  const sqs = [...sources.matchAll(/new (\w+)Command\(/g)]
    .map((m) => m[1]!)
    .filter((c) => /Message|Queue/.test(c))
  assert.deepEqual([...new Set(sqs)].sort(), [
    'ChangeMessageVisibility',
    'DeleteMessage',
    'GetQueueAttributes',
    'ReceiveMessage',
    'SendMessage',
  ])
  const worker = block('data', 'aws_iam_policy_document', 'worker')
  for (const action of sqs) assert.match(worker, new RegExp(`"sqs:${action}"`))
  // The gateway sends and looks; it never takes a message.
  const gateway = block('data', 'aws_iam_policy_document', 'gateway')
  assert.match(gateway, /actions\s+= \["sqs:SendMessage"\]/)
  assert.doesNotMatch(gateway, /ReceiveMessage|DeleteMessage|ChangeMessageVisibility/)
  // Each role reads its OWN secret.
  assert.match(gateway, /resources = \[aws_secretsmanager_secret\.gateway_tokens\.arn\]/)
  assert.doesNotMatch(gateway, /agent_api_key/)
  assert.match(worker, /resources = local\.worker_secret_arns/)
  assert.doesNotMatch(worker, /gateway_tokens/)
  // No wildcard action, no admin, no pass-role - and one "*" resource: ECR's login token, which
  // has no resource to name.
  assert.doesNotMatch(
    terraform,
    /"(dynamodb|secretsmanager|lambda|iam|kms|s3|ecs|ecr|logs|sts):\*"/,
  )
  assert.doesNotMatch(
    terraform,
    /AdministratorAccess|PowerUserAccess|iam:PassRole|aws_iam_role_policy_attachment/,
  )
  const stars = [...terraform.matchAll(/resources\s+= \["\*"\]/g)]
  assert.equal(stars.length, 1)
  assert.match(terraform, /actions\s+= \["ecr:GetAuthorizationToken"\]\s+resources = \["\*"\]/)
  // The TLS-only statements of the queues' and the dead-letter queues' policies are the only
  // `sqs:*` (Denies).
  assert.equal(terraform.match(/"sqs:\*"/g)?.length, 2)
  // Review L4: with a customer managed key, the ECS execution role can decrypt the secrets it
  // injects (or a task would not start).
  assert.match(
    block('data', 'aws_iam_policy_document', 'execution_secrets'),
    /for_each = local\.kms == null \? \[\] : \[local\.kms\][\s\S]*actions\s+= \["kms:Decrypt"\]/,
  )
})

test('every variable a deployment sets is one the configuration reads', () => {
  const names = new Set<string>()
  for (const m of terraform.matchAll(/^\s*([A-Z][A-Z0-9_]{2,})\s*=/gm)) names.add(m[1]!)
  for (const m of terraform.matchAll(/name = "([A-Z][A-Z0-9_]{2,})", valueFrom/g)) names.add(m[1]!)
  assert.ok(names.size >= 10, [...names].join(', '))
  for (const name of names) {
    assert.ok(
      new RegExp(`'${name}'`).test(sources) ||
        SECRET_NAMES.some((s) => name === `${s}_SECRET_ID`) ||
        // The functions' handler files and ECS's own keys are not variables.
        ['FARGATE', 'LINUX'].includes(name),
      `${name} is set by Terraform and read by nothing`,
    )
  }
  // Nothing local-only is ever set by a deployment.
  for (const name of ['SWARM_LOCAL', 'DYNAMODB_ENDPOINT', 'SQS_ENDPOINT', 'GATEWAY_AUTH']) {
    assert.ok(!names.has(name), name)
    assert.doesNotMatch(terraform, new RegExp(name))
  }
  // And what a deployment's runtime sets is what refuses them (config.ts).
  assert.ok(AWS_RUNTIME_VARS.includes('AWS_LAMBDA_FUNCTION_NAME'))
  assert.ok(AWS_RUNTIME_VARS.includes('ECS_CONTAINER_METADATA_URI_V4'))
})

test('a container runs as the image is built to run: uid 1000, a read-only root, a volume at /tmp', () => {
  const hardening = /container_hardening = \{([\s\S]*?)\n  \}/.exec(terraform)![1]!
  assert.match(hardening, /user\s+= "1000:1000"/)
  assert.match(hardening, /readonlyRootFilesystem = true/)
  assert.match(hardening, /containerPath = "\/tmp"/)
  for (const role of ['worker', 'gateway']) {
    const task = block('resource', 'aws_ecs_task_definition', role)
    assert.match(task, /merge\(local\.container_hardening, \{/)
    assert.match(task, new RegExp(`command\\s+= \\["${role}"\\]`))
    assert.match(block('resource', 'aws_ecs_service', role), /assign_public_ip = false/)
  }
  // The gateway's load balancer speaks HTTPS only.
  const listener = block('resource', 'aws_lb_listener', 'gateway')
  assert.match(listener, /protocol\s+= "HTTPS"/)
  assert.deepEqual(resourcesOf('aws_lb_listener'), ['gateway'])
})

test('the image: distroless, uid 1000, an allowlisted build context that holds no secret file', () => {
  const dockerfile = read('Dockerfile')
  assert.match(dockerfile, /^ARG RUNTIME_IMAGE=gcr\.io\/distroless\/cc-debian12:nonroot$/m)
  assert.match(dockerfile, /^USER 1000:1000$/m)
  assert.match(dockerfile, /^ENTRYPOINT \["\/usr\/local\/bin\/node".*"\/app\/src\/main\.ts"\]$/m)
  assert.doesNotMatch(dockerfile, /^(ENV|ARG) .*(KEY|TOKEN|SECRET)/m)
  const ignore = read('Dockerfile.dockerignore')
    .split('\n')
    .filter((l) => l && !l.startsWith('#'))
  assert.equal(ignore[0], '**', 'everything is left out first')
  assert.ok(ignore.includes('!examples/swarm-aws/src/**'))
  assert.ok(ignore.includes('**/.env'))
  assert.ok(!ignore.some((l) => /deploy|tfvars|tfstate/.test(l) && l.startsWith('!')))
})

test('the workflow runs locally only: no AWS credentials, a read-only token, nothing that can deploy', () => {
  const workflow = read('../../.github/workflows/swarm-aws.yml')
  const lines = withoutComments(workflow)
  assert.match(lines, /^permissions:\n {2}contents: read$/m)
  assert.equal(lines.match(/permissions:/g)?.length, 1, 'no job widens it')
  assert.doesNotMatch(lines, /id-token|secrets\.|configure-aws-credentials|role-to-assume/)
  assert.doesNotMatch(
    lines,
    /AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|AWS_SESSION_TOKEN|AWS_PROFILE/,
  )
  assert.doesNotMatch(
    lines,
    /terraform (plan|apply|destroy|import)|aws (configure|sts|s3|lambda|ecs|ecr)\b/,
  )
  assert.doesNotMatch(lines, /docker (push|login)|--push\b/)
  assert.match(lines, /terraform init -backend=false -input=false -lockfile=readonly/)
  assert.match(lines, /REQUIRE_DYNAMODB_LOCAL: '1'/)
  // A command that exits non-zero on purpose never decides a step under `pipefail`: its output
  // is kept, and what it SAID is checked.
  assert.doesNotMatch(
    lines,
    /\| grep -q/,
    'a pipe into grep -q can fail the step for the wrong reason',
  )
  const joined = lines.replace(/\\\n\s*/g, ' ')
  const runs = joined.split('\n').filter((l) => l.includes('docker run '))
  assert.ok(runs.length >= 3)
  for (const run of runs) assert.match(run, /\|\| true\)"/, run)
})

test('what the tests download is pinned: a dated archive and its checksum; the provider by its lock file', () => {
  const script = read('scripts/dynamodb-local.mjs')
  assert.match(script, /version: '\d{4}-\d{2}-\d{2}'/)
  assert.match(script, /sha256: '[0-9a-f]{64}'/)
  assert.match(script, /url: 'https:\/\/[^']+dynamodb_local_\d{4}-\d{2}-\d{2}\.tar\.gz'/)
  assert.doesNotMatch(script, /_latest/)
  // Checked BEFORE it is unpacked.
  assert.ok(script.indexOf('sum !== DYNAMODB_LOCAL.sha256') < script.indexOf("spawnSync('tar'"))
  const lock = read(`${TF}/.terraform.lock.hcl`)
  assert.match(lock, /provider "registry\.terraform\.io\/hashicorp\/aws"/)
  assert.match(lock, /version\s+= "\d+\.\d+\.\d+"/)
  assert.ok((lock.match(/"zh:/g) ?? []).length >= 10)
  const version = /version\s+= "~> (\d+\.\d+)"/.exec(read(`${TF}/versions.tf`))![1]
  assert.ok(lock.includes(`constraints = "~> ${version}"`))
})

test(
  'the Lambda package: both handlers, and a package.json that names only what is on npm',
  {
    skip: existsSync(new URL('../dist/lambda/package.json', import.meta.url))
      ? false
      : 'dist/lambda is not built: run `pnpm nx build swarm-aws` first',
  },
  () => {
    const pkg = JSON.parse(read('dist/lambda/package.json')) as {
      type: string
      dependencies: Record<string, string>
    }
    assert.equal(pkg.type, 'module')
    for (const [name, version] of Object.entries(pkg.dependencies)) {
      assert.doesNotMatch(version, /workspace:|file:|link:/, name)
      assert.match(version, EXACT_VERSION, `${name}: an exact version, never a range`)
    }
    assert.ok(!('swarm-shared' in pkg.dependencies), 'private: bundled, not installed')
    const agent = JSON.parse(read('../../packages/agent/package.json')) as { version: string }
    assert.equal(pkg.dependencies['@dudko.dev/agent'], agent.version)
    assert.deepEqual(pkg.dependencies, lambdaManifest(ROOT).dependencies, 'what build.mjs wrote')
    for (const name of [
      '@aws-sdk/client-dynamodb',
      '@aws-sdk/client-sqs',
      '@aws-sdk/client-secrets-manager',
    ]) {
      assert.ok(name in pkg.dependencies, name)
    }
    // The handlers Terraform names.
    for (const [file, handler] of [
      ['worker.mjs', 'worker.handler'],
      ['gateway.mjs', 'gateway.handler'],
    ] as const) {
      assert.match(read(`dist/lambda/${file}`), /export \{[^}]*\bhandler\b/)
      assert.match(terraform, new RegExp(`handler\\s+= "${handler.replace('.', '\\.')}"`))
    }
    // Nothing of the tests or of a local try is in what is deployed.
    const bundle = readdirSync(new URL('../dist/lambda', import.meta.url))
      .filter((f) => f.endsWith('.mjs'))
      .map((f) => read(`dist/lambda/${f}`))
      .join('\n')
    assert.doesNotMatch(bundle, /sqs-fake|startSqsFake|CreateTableCommand/)
  },
)

// Review H1: a manifest with ranges and an `npm install` at deploy time would take whatever was
// published since - of the core too. The functions' package names exact versions (the ones
// pnpm-lock.yaml resolved), and its node_modules is a `pnpm deploy` from the lockfile.
test('the Lambda package is pinned: exact versions from the lockfile, the core at packages/agent, node_modules from pnpm deploy', () => {
  const manifest = lambdaManifest(ROOT)
  const agent = JSON.parse(read('../../packages/agent/package.json')) as { version: string }
  const pkg = JSON.parse(read('package.json')) as {
    dependencies: Record<string, string>
    scripts: Record<string, string>
  }
  assert.deepEqual(
    Object.keys(manifest.dependencies),
    Object.keys(pkg.dependencies)
      .filter((n) => n !== 'swarm-shared')
      .sort(),
  )
  for (const [name, version] of Object.entries(manifest.dependencies)) {
    assert.match(version, EXACT_VERSION, `${name}: ${version}`)
    assert.doesNotMatch(version, /[\^~*xX<>= |]/, `${name}: no range`)
    if (name !== '@dudko.dev/agent') assert.equal(version, resolvedVersion(ROOT, name), name)
  }
  assert.equal(manifest.dependencies['@dudko.dev/agent'], agent.version)
  // The lockfile names these very versions for this project.
  const lock = read('../../pnpm-lock.yaml')
  const importer = lock.slice(lock.indexOf('\n  examples/swarm-aws:\n'))
  for (const [name, version] of Object.entries(manifest.dependencies)) {
    if (name === '@dudko.dev/agent') continue
    const at =
      importer.indexOf(`\n      '${name}':\n`) >= 0
        ? importer.indexOf(`\n      '${name}':\n`)
        : importer.indexOf(`\n      ${name}:\n`)
    assert.ok(at >= 0, `${name} in the lockfile's importer`)
    assert.match(
      importer.slice(at, at + 400),
      new RegExp(`version: ${version.replaceAll('.', '\\.')}\\b`),
      name,
    )
  }
  // A version that is not exact is refused when the manifest is made.
  assert.throws(() => lambdaManifest(ROOT, ['not-a-dependency-of-this-project']))
  // Packaging: pnpm deploy from the frozen lockfile - never npm install.
  assert.equal(pkg.scripts['package:lambda'], 'node scripts/package-lambda.mjs')
  const packaging = withoutComments(read('scripts/package-lambda.mjs'))
  assert.match(packaging, /'deploy',\s*'--prod',\s*'--frozen-lockfile'/)
  assert.doesNotMatch(packaging, /npm (install|i)\b/)
  const readme = read('README.md')
  const deploying = readme.slice(readme.indexOf('## Deploying'), readme.indexOf('## Security'))
  assert.match(deploying, /package:lambda/)
  assert.doesNotMatch(deploying, /npm install --/)
})

// Review L7: a session's TURN_TIMEOUT_MS is decided by the GATEWAY, from its WORKER_RUNTIME:
// Terraform gives both roles the same (a deployment by hand must too: README).
test("the gateway knows how the workers run: WORKER_RUNTIME is the deployment's, set on every role", () => {
  assert.match(terraform, /platform_env = merge\(\s*\{[^}]*WORKER_RUNTIME\s+= var\.worker_runtime/)
  assert.match(block('resource', 'aws_lambda_function', 'gateway'), /local\.platform_env/)
  assert.match(terraform, /container_env = merge\(local\.platform_env/)
  for (const name of ['turns', 'control']) {
    assert.match(block('resource', 'aws_lambda_function', name), /merge\(local\.platform_env/)
  }
  assert.match(
    read('README.md'),
    /must set `WORKER_RUNTIME=lambda` \(or `TURN_TIMEOUT_MS`\) on the gateway too/,
  )
})

// Review L9: a role runs on the same Node whichever way it is deployed.
test("the image's Node is the Lambda runtime's major", () => {
  const image = /ARG NODE_IMAGE=node:(\d+)-/.exec(read('Dockerfile'))?.[1]
  const runtimes = new Set(
    [...terraform.matchAll(/runtime\s+= "nodejs(\d+)\.x"/g)].map((m) => m[1]),
  )
  assert.deepEqual([...runtimes], [image])
  assert.match(
    read('../../.github/workflows/swarm-aws.yml'),
    new RegExp(`node-version: '${image}'`),
  )
})
