# The swarm as Lambda functions: the gateway behind a streaming Function URL, and the worker as two
# functions - one per queue, each fed by an event source mapping.
#
# THE WORKER HAS NO WAY IN BUT ITS QUEUES. It has no Function URL, and there is NO
# `aws_lambda_permission` for it: no principal - no other service, no other account, nobody - may
# invoke it. An event source mapping polls the queue AS THE FUNCTION'S OWN ROLE and hands it what
# it received; who may put a message on a queue is the queue's policy (sqs.tf).

locals {
  package      = var.lambda_package
  package_hash = local.any_lambda && var.deploy_compute ? filebase64sha256(var.lambda_package) : null
}

# --- the worker: attempts -------------------------------------------------------------------------------

resource "aws_lambda_function" "turns" {
  count = local.deploy_lambda_worker ? 1 : 0

  function_name    = "${var.name}-turns"
  description      = "One attempt of a turn's or a child's phase per invocation."
  role             = aws_iam_role.worker.arn
  filename         = local.package
  source_code_hash = local.package_hash
  handler          = "worker.handler"
  runtime          = "nodejs22.x"
  architectures    = [var.lambda_architecture]
  memory_size      = var.worker_scaling.memory_mb
  timeout          = local.lambda_timeout_seconds
  # Its own share of the account's concurrency: no number of open event streams can take it.
  reserved_concurrent_executions = var.reserve_concurrency ? var.worker_scaling.max_turns : -1

  ephemeral_storage {
    size = 512
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.worker.name
  }

  environment {
    variables = merge(local.platform_env, var.worker_env, local.worker_secret_env)
  }
}

resource "aws_lambda_event_source_mapping" "turns" {
  count = local.deploy_lambda_worker ? 1 : 0

  event_source_arn = aws_sqs_queue.turns.arn
  function_name    = aws_lambda_function.turns[0].arn
  # One attempt per invocation: an attempt takes minutes, and its verdict is its message's alone.
  batch_size = 1
  # A message that is not done comes back by itself; the rest of a batch does not come with it.
  function_response_types = ["ReportBatchItemFailures"]

  # The most attempts that run at once - the deployment's spending cap on model calls.
  scaling_config {
    maximum_concurrency = var.worker_scaling.max_turns
  }
}

# --- the worker: control --------------------------------------------------------------------------------
#
# The same code, a function of its own: its concurrency is its own, so no number of attempts can
# keep a timer, a pipeline's next step or the sweep waiting.

resource "aws_lambda_function" "control" {
  count = local.deploy_lambda_worker ? 1 : 0

  function_name                  = "${var.name}-control"
  description                    = "Pipeline replays, timers and the sweep."
  role                           = aws_iam_role.worker.arn
  filename                       = local.package
  source_code_hash               = local.package_hash
  handler                        = "worker.handler"
  runtime                        = "nodejs22.x"
  architectures                  = [var.lambda_architecture]
  memory_size                    = var.worker_scaling.memory_mb
  timeout                        = local.control_timeout_seconds
  reserved_concurrent_executions = var.reserve_concurrency ? var.worker_scaling.max_control : -1

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.worker.name
  }

  environment {
    variables = merge(local.platform_env, var.worker_env, local.worker_secret_env)
  }
}

resource "aws_lambda_event_source_mapping" "control" {
  count = local.deploy_lambda_worker ? 1 : 0

  event_source_arn = aws_sqs_queue.control.arn
  function_name    = aws_lambda_function.control[0].arn
  # One message per invocation: an invocation answers its batch only when every message of it is
  # done, so a sweep (or a long replay) in a batch would hold the timers beside it - and their
  # receive counts - until it ends.
  batch_size              = 1
  function_response_types = ["ReportBatchItemFailures"]

  scaling_config {
    maximum_concurrency = var.worker_scaling.max_control
  }
}

# --- the gateway ----------------------------------------------------------------------------------------

resource "aws_lambda_function" "gateway" {
  count = local.deploy_lambda_gw ? 1 : 0

  function_name    = "${var.name}-gateway"
  description      = "The HTTP API and its event streams (a streaming Function URL)."
  role             = aws_iam_role.gateway.arn
  filename         = local.package
  source_code_hash = local.package_hash
  handler          = "gateway.handler"
  runtime          = "nodejs22.x"
  architectures    = [var.lambda_architecture]
  memory_size      = var.gateway_scaling.memory_mb
  # An open event stream is an invocation: it is ended on purpose shortly before this, and the
  # client reconnects with Last-Event-ID.
  timeout = local.lambda_timeout_seconds
  # Every open stream holds one invocation: the cap on streams, and on what they cost - reserved,
  # so that streams never take the worker's concurrency (reserve_concurrency = false: none, and
  # the account's own limit is the only cap).
  reserved_concurrent_executions = var.reserve_concurrency ? var.gateway_scaling.max_concurrency : -1

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.gateway.name
  }

  environment {
    variables = merge(
      local.platform_env,
      # One invocation serves one request: an execution environment holds one stream at a time
      # (a little room for one that is still being let go when the next request comes).
      { SSE_MAX_CONNECTIONS = "4" },
      var.gateway_env,
      local.gateway_secret_env,
    )
  }
}

resource "aws_lambda_function_url" "gateway" {
  count = local.deploy_lambda_gw ? 1 : 0

  function_name      = aws_lambda_function.gateway[0].function_name
  authorization_type = var.gateway_public ? "NONE" : "AWS_IAM"
  # The response is written as it comes: an event stream's frames reach the client one by one.
  invoke_mode = "RESPONSE_STREAM"
}

# A public URL: its bearer tokens are then its only lock (the app checks them before anything
# else). The ONLY permission in this configuration that lets somebody invoke a function.
resource "aws_lambda_permission" "gateway_url" {
  count = local.deploy_lambda_gw && var.gateway_public ? 1 : 0

  statement_id           = "PublicFunctionUrl"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.gateway[0].function_name
  principal              = "*"
  function_url_auth_type = "NONE"
}

resource "aws_lambda_permission" "gateway_url_invoke" {
  count = local.deploy_lambda_gw && var.gateway_public ? 1 : 0

  statement_id             = "PublicFunctionUrlInvoke"
  action                   = "lambda:InvokeFunction"
  function_name            = aws_lambda_function.gateway[0].function_name
  principal                = "*"
  invoked_via_function_url = true
}
