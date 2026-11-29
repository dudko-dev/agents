# Three roles, each with what it does and nothing else: the gateway (the API: the session's
# transitions, and the messages they decide), the worker (the attempts, the control work), and the
# sweep's schedule (one message a minute on one queue). No role may read another's secret, scan
# the table, change it, or touch anything outside the swarm.

locals {
  # DynamoDB, as the app uses it (src/dynamo.ts): items by key, ranges of a partition, and
  # transactions of puts, deletes and condition checks. No Scan, no UpdateItem, no table
  # administration.
  table_actions = [
    "dynamodb:GetItem",
    "dynamodb:BatchGetItem",
    "dynamodb:Query",
    "dynamodb:PutItem",
    "dynamodb:DeleteItem",
    "dynamodb:BatchWriteItem",
    "dynamodb:ConditionCheckItem",
  ]
}

# Who may wear a role: the services that run the swarm, and - where the service says for whom it
# asks (ECS, EventBridge Scheduler) - only for this account's own resources (the confused-deputy
# guard). Lambda takes a function's role for that function alone and passes no such context: a
# condition there would keep the function from starting.
data "aws_iam_policy_document" "assume" {
  for_each = {
    compute   = { plain = ["lambda.amazonaws.com"], scoped = ["ecs-tasks.amazonaws.com"] }
    scheduler = { plain = [], scoped = ["scheduler.amazonaws.com"] }
  }

  dynamic "statement" {
    for_each = length(each.value.plain) > 0 ? [each.value.plain] : []

    content {
      actions = ["sts:AssumeRole"]

      principals {
        type        = "Service"
        identifiers = statement.value
      }
    }
  }

  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = each.value.scoped
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.account]
    }
  }
}

# --- the gateway ----------------------------------------------------------------------------------------

resource "aws_iam_role" "gateway" {
  name               = "${var.name}-gateway"
  assume_role_policy = data.aws_iam_policy_document.assume["compute"].json
}

data "aws_iam_policy_document" "gateway" {
  statement {
    sid       = "Table"
    actions   = local.table_actions
    resources = [aws_dynamodb_table.swarm.arn]
  }

  # The effects of a transition: messages on the two queues. It never takes one.
  statement {
    sid       = "Send"
    actions   = ["sqs:SendMessage"]
    resources = [aws_sqs_queue.turns.arn, aws_sqs_queue.control.arn]
  }

  statement {
    sid       = "ItsOwnSecret"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [aws_secretsmanager_secret.gateway_tokens.arn]
  }

  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.gateway.arn}:*"]
  }

  dynamic "statement" {
    for_each = local.kms == null ? [] : [local.kms]

    content {
      sid       = "Key"
      actions   = ["kms:Decrypt", "kms:GenerateDataKey"]
      resources = [statement.value]
    }
  }
}

resource "aws_iam_role_policy" "gateway" {
  name   = "swarm"
  role   = aws_iam_role.gateway.id
  policy = data.aws_iam_policy_document.gateway.json
}

# --- the worker -----------------------------------------------------------------------------------------

resource "aws_iam_role" "worker" {
  name               = "${var.name}-worker"
  assume_role_policy = data.aws_iam_policy_document.assume["compute"].json
}

data "aws_iam_policy_document" "worker" {
  statement {
    sid       = "Table"
    actions   = local.table_actions
    resources = [aws_dynamodb_table.swarm.arn]
  }

  # The sweep reads the index of the sessions with something due.
  statement {
    sid       = "SweepIndex"
    actions   = ["dynamodb:Query"]
    resources = ["${aws_dynamodb_table.swarm.arn}/index/sweep"]
  }

  # It takes the messages of both queues (GetQueueAttributes: the event source mapping's own
  # need, and the watchdog's look at what waits) and sends the ones its transitions decide.
  statement {
    sid = "Queues"
    actions = [
      "sqs:ReceiveMessage",
      "sqs:DeleteMessage",
      "sqs:ChangeMessageVisibility",
      "sqs:GetQueueAttributes",
      "sqs:SendMessage",
    ]
    resources = [aws_sqs_queue.turns.arn, aws_sqs_queue.control.arn]
  }

  statement {
    sid       = "ItsOwnSecrets"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = local.worker_secret_arns
  }

  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.worker.arn}:*"]
  }

  dynamic "statement" {
    for_each = local.kms == null ? [] : [local.kms]

    content {
      sid       = "Key"
      actions   = ["kms:Decrypt", "kms:GenerateDataKey"]
      resources = [statement.value]
    }
  }
}

resource "aws_iam_role_policy" "worker" {
  name   = "swarm"
  role   = aws_iam_role.worker.id
  policy = data.aws_iam_policy_document.worker.json
}

# The gateway reads the watchdog's count of waiting messages too (a transition of its own may run
# a drain; the watchdog itself runs in the worker): nothing else of a queue.
data "aws_iam_policy_document" "gateway_queue_attributes" {
  statement {
    sid       = "Backlog"
    actions   = ["sqs:GetQueueAttributes"]
    resources = [aws_sqs_queue.turns.arn, aws_sqs_queue.control.arn]
  }
}

resource "aws_iam_role_policy" "gateway_queue_attributes" {
  name   = "backlog"
  role   = aws_iam_role.gateway.id
  policy = data.aws_iam_policy_document.gateway_queue_attributes.json
}

# --- the sweep's schedule -------------------------------------------------------------------------------

resource "aws_iam_role" "scheduler" {
  name               = "${var.name}-sweep"
  assume_role_policy = data.aws_iam_policy_document.assume["scheduler"].json
}

data "aws_iam_policy_document" "scheduler" {
  # One message, on one queue. It cannot invoke a function, and cannot reach the turns queue.
  statement {
    actions   = ["sqs:SendMessage"]
    resources = [aws_sqs_queue.control.arn]
  }

  dynamic "statement" {
    for_each = local.kms == null ? [] : [local.kms]

    content {
      actions   = ["kms:GenerateDataKey", "kms:Decrypt"]
      resources = [statement.value]
    }
  }
}

resource "aws_iam_role_policy" "scheduler" {
  name   = "sweep"
  role   = aws_iam_role.scheduler.id
  policy = data.aws_iam_policy_document.scheduler.json
}

# --- what ECS itself needs to start a task (containers only) --------------------------------------------

resource "aws_iam_role" "execution" {
  count = local.any_container ? 1 : 0

  name               = "${var.name}-ecs-execution"
  assume_role_policy = data.aws_iam_policy_document.assume["compute"].json
}

data "aws_iam_policy_document" "execution" {
  count = local.any_container ? 1 : 0

  statement {
    sid       = "PullToken"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }

  statement {
    sid       = "Pull"
    actions   = ["ecr:BatchCheckLayerAvailability", "ecr:GetDownloadUrlForLayer", "ecr:BatchGetImage"]
    resources = [aws_ecr_repository.image[0].arn]
  }

  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.gateway.arn}:*", "${aws_cloudwatch_log_group.worker.arn}:*"]
  }
}

resource "aws_iam_role_policy" "execution" {
  count = local.any_container ? 1 : 0

  name   = "start"
  role   = aws_iam_role.execution[0].id
  policy = data.aws_iam_policy_document.execution[0].json
}

# --- the logs -------------------------------------------------------------------------------------------

resource "aws_cloudwatch_log_group" "gateway" {
  name              = "/${var.name}/gateway"
  retention_in_days = var.log_retention_days
  kms_key_id        = local.kms
}

resource "aws_cloudwatch_log_group" "worker" {
  name              = "/${var.name}/worker"
  retention_in_days = var.log_retention_days
  kms_key_id        = local.kms
}
