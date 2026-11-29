data "aws_caller_identity" "this" {}
data "aws_partition" "this" {}

locals {
  account   = data.aws_caller_identity.this.account_id
  partition = data.aws_partition.this.partition

  worker_on_lambda     = var.worker_runtime == "lambda"
  gateway_on_lambda    = var.gateway_runtime == "lambda"
  any_lambda           = local.worker_on_lambda || local.gateway_on_lambda
  any_container        = !local.worker_on_lambda || !local.gateway_on_lambda
  deploy_lambda_worker = var.deploy_compute && local.worker_on_lambda
  deploy_ecs_worker    = var.deploy_compute && !local.worker_on_lambda
  deploy_lambda_gw     = var.deploy_compute && local.gateway_on_lambda
  deploy_ecs_gw        = var.deploy_compute && !local.gateway_on_lambda
  deploy_ecs           = var.deploy_compute && local.any_container

  # A Lambda invocation ends at 15 minutes whatever it is doing.
  lambda_timeout_seconds = 900
  # A control message is short: a pipeline's replay, a timer, the sweep.
  control_timeout_seconds = 300
  # How long a message a CONTAINER took stays hidden (the worker extends it while it works; a
  # worker that died leaves its message hidden for this long).
  container_visibility_seconds = 60

  kms = var.kms_key_arn != "" ? var.kms_key_arn : null

  # What every process needs to find DynamoDB and SQS (src/config.ts: platformConfig). AWS_REGION
  # is set by Lambda itself (a reserved variable there) and by hand for a container.
  platform_env = merge(
    {
      DYNAMODB_TABLE        = aws_dynamodb_table.swarm.name
      SQS_QUEUE_TURNS_URL   = aws_sqs_queue.turns.url
      SQS_QUEUE_CONTROL_URL = aws_sqs_queue.control.url
      WORKER_RUNTIME        = var.worker_runtime
    },
    var.turn_timeout_ms == null ? {} : { TURN_TIMEOUT_MS = tostring(var.turn_timeout_ms) },
  )

  # Secrets are named, never given: the process reads them from Secrets Manager when it starts
  # (src/secrets.ts), as its own role.
  gateway_secret_env = {
    GATEWAY_TOKENS_SECRET_ID = aws_secretsmanager_secret.gateway_tokens.arn
  }
  worker_secret_env = merge(
    { AGENT_API_KEY_SECRET_ID = aws_secretsmanager_secret.agent_api_key.arn },
    { for name, arn in var.worker_secret_ids : "${name}_SECRET_ID" => arn },
  )
  worker_secret_arns = concat(
    [aws_secretsmanager_secret.agent_api_key.arn],
    values(var.worker_secret_ids),
  )
}

# --- the secrets: made here, filled by the owner --------------------------------------------------------
#
# No value is ever in this configuration or in its state: Terraform makes the (empty) secret, the
# owner puts a value in it (README "Deploying").

resource "aws_secretsmanager_secret" "gateway_tokens" {
  name        = "${var.name}/gateway-tokens"
  description = "GATEWAY_TOKENS: the API's bearer tokens, comma separated (16+ characters each)."
  kms_key_id  = local.kms
}

resource "aws_secretsmanager_secret" "agent_api_key" {
  name        = "${var.name}/agent-api-key"
  description = "AGENT_API_KEY: the model provider's key."
  kms_key_id  = local.kms
}

# --- the image's home (containers only) -----------------------------------------------------------------

resource "aws_ecr_repository" "image" {
  count = local.any_container ? 1 : 0

  name                 = var.name
  image_tag_mutability = "IMMUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }

  encryption_configuration {
    encryption_type = local.kms == null ? "AES256" : "KMS"
    kms_key         = local.kms
  }
}
