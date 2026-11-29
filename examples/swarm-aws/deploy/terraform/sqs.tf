# Two standard queues and their dead-letter queues (src/queue.ts says why two, and why standard).

locals {
  # An event source mapping needs its queue's visibility timeout to be at least the function's
  # timeout (a message must stay hidden for as long as the invocation it was handed to may run).
  turns_visibility_seconds   = local.worker_on_lambda ? local.lambda_timeout_seconds + 30 : local.container_visibility_seconds
  control_visibility_seconds = local.worker_on_lambda ? local.control_timeout_seconds + 30 : local.container_visibility_seconds
}

resource "aws_sqs_queue" "turns_dlq" {
  name                              = "${var.name}-turns-dlq"
  message_retention_seconds         = 1209600
  sqs_managed_sse_enabled           = local.kms == null ? true : null
  kms_master_key_id                 = local.kms
  kms_data_key_reuse_period_seconds = local.kms == null ? null : 300
}

resource "aws_sqs_queue" "control_dlq" {
  name                              = "${var.name}-control-dlq"
  message_retention_seconds         = 1209600
  sqs_managed_sse_enabled           = local.kms == null ? true : null
  kms_master_key_id                 = local.kms
  kms_data_key_reuse_period_seconds = local.kms == null ? null : 300
}

# Attempts: one message per attempt of a turn's or a child's phase.
resource "aws_sqs_queue" "turns" {
  name                       = "${var.name}-turns"
  visibility_timeout_seconds = local.turns_visibility_seconds
  # A message nobody took for four days has nothing left to run (its session's watchdog failed
  # or redrove its phase long before).
  message_retention_seconds = 345600
  # A long poll by default: an empty receive costs as much as a full one.
  receive_wait_time_seconds         = 20
  sqs_managed_sse_enabled           = local.kms == null ? true : null
  kms_master_key_id                 = local.kms
  kms_data_key_reuse_period_seconds = local.kms == null ? null : 300

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.turns_dlq.arn
    maxReceiveCount     = var.max_receive_count
  })
}

# Control: pipeline replays, timers, the sweep. A queue of its own - and consumers of its own -
# so that attempts, however many and however long, never keep a timer or a replay waiting.
resource "aws_sqs_queue" "control" {
  name                              = "${var.name}-control"
  visibility_timeout_seconds        = local.control_visibility_seconds
  message_retention_seconds         = 345600
  receive_wait_time_seconds         = 20
  sqs_managed_sse_enabled           = local.kms == null ? true : null
  kms_master_key_id                 = local.kms
  kms_data_key_reuse_period_seconds = local.kms == null ? null : 300

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.control_dlq.arn
    maxReceiveCount     = var.max_receive_count
  })
}

resource "aws_sqs_queue_redrive_allow_policy" "turns_dlq" {
  queue_url = aws_sqs_queue.turns_dlq.id
  redrive_allow_policy = jsonencode({
    redrivePermission = "byQueue"
    sourceQueueArns   = [aws_sqs_queue.turns.arn]
  })
}

resource "aws_sqs_queue_redrive_allow_policy" "control_dlq" {
  queue_url = aws_sqs_queue.control_dlq.id
  redrive_allow_policy = jsonencode({
    redrivePermission = "byQueue"
    sourceQueueArns   = [aws_sqs_queue.control.arn]
  })
}

# WHO MAY PUT A MESSAGE ON A QUEUE is who may start work in the swarm: the worker has no other way
# in. A queue's own policy says it, whatever identity policies grant elsewhere in the account: only
# the gateway's role, the worker's role, the sweep's schedule - and the operators named in
# `operator_role_arns` (to move messages back from a dead-letter queue: a message move task sends
# as the principal that started it) - may send; every other principal is denied, and nothing
# travels in clear. What a policy cannot stop: whoever may rewrite it (an administrator of the
# account), redeploy the worker or pass its role.
data "aws_iam_policy_document" "queue" {
  for_each = {
    turns   = { arn = aws_sqs_queue.turns.arn, senders = concat([aws_iam_role.gateway.arn, aws_iam_role.worker.arn], var.operator_role_arns) }
    control = { arn = aws_sqs_queue.control.arn, senders = concat([aws_iam_role.gateway.arn, aws_iam_role.worker.arn, aws_iam_role.scheduler.arn], var.operator_role_arns) }
  }

  statement {
    sid       = "OnlyTheSwarmSends"
    effect    = "Deny"
    actions   = ["sqs:SendMessage"]
    resources = [each.value.arn]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "ArnNotEquals"
      variable = "aws:PrincipalArn"
      values   = each.value.senders
    }
  }

  statement {
    sid       = "OnlyTheWorkerTakes"
    effect    = "Deny"
    actions   = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility", "sqs:PurgeQueue"]
    resources = [each.value.arn]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "ArnNotEquals"
      variable = "aws:PrincipalArn"
      values   = [aws_iam_role.worker.arn]
    }
  }

  statement {
    sid       = "TlsOnly"
    effect    = "Deny"
    actions   = ["sqs:*"]
    resources = [each.value.arn]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_sqs_queue_policy" "turns" {
  queue_url = aws_sqs_queue.turns.id
  policy    = data.aws_iam_policy_document.queue["turns"].json
}

resource "aws_sqs_queue_policy" "control" {
  queue_url = aws_sqs_queue.control.id
  policy    = data.aws_iam_policy_document.queue["control"].json
}

# The dead-letter queues: nothing travels in clear. Who may read them and move their messages
# back is the account's IAM (an operator's role); SQS moves a message into one by itself.
data "aws_iam_policy_document" "dlq" {
  for_each = {
    turns_dlq   = aws_sqs_queue.turns_dlq.arn
    control_dlq = aws_sqs_queue.control_dlq.arn
  }

  statement {
    sid       = "TlsOnly"
    effect    = "Deny"
    actions   = ["sqs:*"]
    resources = [each.value]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_sqs_queue_policy" "turns_dlq" {
  queue_url = aws_sqs_queue.turns_dlq.id
  policy    = data.aws_iam_policy_document.dlq["turns_dlq"].json
}

resource "aws_sqs_queue_policy" "control_dlq" {
  queue_url = aws_sqs_queue.control_dlq.id
  policy    = data.aws_iam_policy_document.dlq["control_dlq"].json
}

# The sweep: every minute, a message on the control queue (the same way in as every other task).
resource "aws_scheduler_schedule" "sweep" {
  count = var.deploy_compute ? 1 : 0

  name                = "${var.name}-sweep"
  schedule_expression = var.sweep_schedule

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_sqs_queue.control.arn
    role_arn = aws_iam_role.scheduler.arn
    input    = jsonencode({ task = "sweep" })

    retry_policy {
      maximum_event_age_in_seconds = 60
      maximum_retry_attempts       = 0
    }
  }
}
