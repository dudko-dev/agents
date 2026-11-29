# The swarm as containers (ECS Fargate): the same image for both roles (examples/swarm-aws/
# Dockerfile). The WORKER polls the queues itself: it has no port, no load balancer, no inbound
# rule at all - its security group lets nothing in. The GATEWAY sits behind an Application Load
# Balancer (HTTPS), the only thing that may reach it.

resource "aws_ecs_cluster" "swarm" {
  count = local.deploy_ecs ? 1 : 0

  name = var.name

  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

locals {
  # A container is told its region; a secret reaches it as the variable itself (ECS reads it from
  # Secrets Manager when the task starts, as the execution role - never in the task definition).
  container_env = merge(local.platform_env, { AWS_REGION = var.region })

  container_hardening = {
    essential              = true
    user                   = "1000:1000"
    readonlyRootFilesystem = true
    linuxParameters        = { initProcessEnabled = true }
    # The agent's per-run sandbox directory: the only place the process may write.
    mountPoints = [{ sourceVolume = "tmp", containerPath = "/tmp", readOnly = false }]
  }
}

# --- the worker -----------------------------------------------------------------------------------------

resource "aws_security_group" "worker" {
  count = local.deploy_ecs_worker ? 1 : 0

  name        = "${var.name}-worker"
  description = "The swarm's workers: nothing in; out to AWS, the model's provider and MCP servers."
  vpc_id      = var.vpc_id
}

resource "aws_vpc_security_group_egress_rule" "worker" {
  count = local.deploy_ecs_worker ? 1 : 0

  security_group_id = aws_security_group.worker[0].id
  description       = "HTTPS out"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_ecs_task_definition" "worker" {
  count = local.deploy_ecs_worker ? 1 : 0

  family                   = "${var.name}-worker"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.worker_scaling.cpu
  memory                   = var.worker_scaling.memory_mb
  task_role_arn            = aws_iam_role.worker.arn
  execution_role_arn       = aws_iam_role.execution[0].arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = var.image_architecture
  }

  volume {
    name = "tmp"
  }

  container_definitions = jsonencode([merge(local.container_hardening, {
    name    = "worker"
    image   = var.image
    command = ["worker"]
    # After SIGTERM the attempts give their runs up and their messages go back: longer than the
    # worker's own grace (WORKER_SHUTDOWN_GRACE_MS) and a long poll.
    stopTimeout = 60
    environment = [for k, v in merge(
      local.container_env,
      {
        WORKER_MAX_CONCURRENT_TURNS = tostring(var.worker_scaling.turns_per_task)
        WORKER_CONTROL_CONCURRENCY  = tostring(var.worker_scaling.control_per_task)
        SQS_VISIBILITY_SECONDS      = tostring(local.container_visibility_seconds)
      },
      var.worker_env,
    ) : { name = k, value = v }]
    secrets = concat(
      [{ name = "AGENT_API_KEY", valueFrom = aws_secretsmanager_secret.agent_api_key.arn }],
      [for name, arn in var.worker_secret_ids : { name = name, valueFrom = arn }],
    )
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.worker.name
        awslogs-region        = var.region
        awslogs-stream-prefix = "worker"
      }
    }
  })])
}

resource "aws_ecs_service" "worker" {
  count = local.deploy_ecs_worker ? 1 : 0

  name            = "${var.name}-worker"
  cluster         = aws_ecs_cluster.swarm[0].id
  task_definition = aws_ecs_task_definition.worker[0].arn
  desired_count   = var.worker_scaling.tasks
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = var.private_subnet_ids
    security_groups  = [aws_security_group.worker[0].id]
    assign_public_ip = false
  }

  # A deploy starts the new tasks before it stops the old: their attempts are handed over.
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
}

# ECS reads a container's secrets as the execution role - and, with a customer managed key, it
# needs to decrypt them (and the image's layers, and to write the logs) with it: without
# kms:Decrypt here a task would not start at all.
data "aws_iam_policy_document" "execution_secrets" {
  count = local.any_container ? 1 : 0

  statement {
    actions = ["secretsmanager:GetSecretValue"]
    resources = concat(
      local.worker_on_lambda ? [] : local.worker_secret_arns,
      local.gateway_on_lambda ? [] : [aws_secretsmanager_secret.gateway_tokens.arn],
    )
  }

  dynamic "statement" {
    for_each = local.kms == null ? [] : [local.kms]

    content {
      sid       = "Key"
      actions   = ["kms:Decrypt"]
      resources = [statement.value]
    }
  }
}

resource "aws_iam_role_policy" "execution_secrets" {
  count = local.any_container ? 1 : 0

  name   = "secrets"
  role   = aws_iam_role.execution[0].id
  policy = data.aws_iam_policy_document.execution_secrets[0].json
}

# --- the gateway ----------------------------------------------------------------------------------------

resource "aws_security_group" "balancer" {
  count = local.deploy_ecs_gw ? 1 : 0

  name        = "${var.name}-gateway-lb"
  description = "The gateway's load balancer: HTTPS in."
  vpc_id      = var.vpc_id
}

resource "aws_vpc_security_group_ingress_rule" "balancer" {
  for_each = local.deploy_ecs_gw ? toset(var.gateway_ingress_cidrs) : toset([])

  security_group_id = aws_security_group.balancer[0].id
  description       = "HTTPS"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = each.value
}

resource "aws_vpc_security_group_egress_rule" "balancer" {
  count = local.deploy_ecs_gw ? 1 : 0

  security_group_id            = aws_security_group.balancer[0].id
  description                  = "To the gateway's tasks"
  ip_protocol                  = "tcp"
  from_port                    = 8080
  to_port                      = 8080
  referenced_security_group_id = aws_security_group.gateway[0].id
}

resource "aws_security_group" "gateway" {
  count = local.deploy_ecs_gw ? 1 : 0

  name        = "${var.name}-gateway"
  description = "The swarm's gateway: in from its load balancer only; out to AWS."
  vpc_id      = var.vpc_id
}

resource "aws_vpc_security_group_ingress_rule" "gateway" {
  count = local.deploy_ecs_gw ? 1 : 0

  security_group_id            = aws_security_group.gateway[0].id
  description                  = "From the load balancer"
  ip_protocol                  = "tcp"
  from_port                    = 8080
  to_port                      = 8080
  referenced_security_group_id = aws_security_group.balancer[0].id
}

resource "aws_vpc_security_group_egress_rule" "gateway" {
  count = local.deploy_ecs_gw ? 1 : 0

  security_group_id = aws_security_group.gateway[0].id
  description       = "HTTPS out"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_lb" "gateway" {
  count = local.deploy_ecs_gw ? 1 : 0

  name               = "${var.name}-gateway"
  load_balancer_type = "application"
  subnets            = var.public_subnet_ids
  security_groups    = [aws_security_group.balancer[0].id]
  # An event stream says something at least every SSE_KEEPALIVE_MS (15 s): well inside this.
  idle_timeout               = 120
  drop_invalid_header_fields = true
}

resource "aws_lb_target_group" "gateway" {
  count = local.deploy_ecs_gw ? 1 : 0

  name        = "${var.name}-gateway"
  port        = 8080
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = var.vpc_id
  # A task that leaves ends its streams at once (SIGTERM); clients reconnect elsewhere.
  deregistration_delay = 15

  health_check {
    path                = "/healthz"
    matcher             = "200"
    interval            = 15
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}

resource "aws_lb_listener" "gateway" {
  count = local.deploy_ecs_gw ? 1 : 0

  load_balancer_arn = aws_lb.gateway[0].arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.certificate_arn

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.gateway[0].arn
  }
}

resource "aws_ecs_task_definition" "gateway" {
  count = local.deploy_ecs_gw ? 1 : 0

  family                   = "${var.name}-gateway"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.gateway_scaling.cpu
  memory                   = var.gateway_scaling.memory_mb
  task_role_arn            = aws_iam_role.gateway.arn
  execution_role_arn       = aws_iam_role.execution[0].arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = var.image_architecture
  }

  volume {
    name = "tmp"
  }

  container_definitions = jsonencode([merge(local.container_hardening, {
    name         = "gateway"
    image        = var.image
    command      = ["gateway"]
    portMappings = [{ containerPort = 8080, protocol = "tcp" }]
    environment = [for k, v in merge(
      local.container_env,
      {
        PORT                = "8080"
        SSE_MAX_CONNECTIONS = tostring(var.gateway_scaling.streams)
      },
      var.gateway_env,
    ) : { name = k, value = v }]
    secrets = [{ name = "GATEWAY_TOKENS", valueFrom = aws_secretsmanager_secret.gateway_tokens.arn }]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.gateway.name
        awslogs-region        = var.region
        awslogs-stream-prefix = "gateway"
      }
    }
  })])
}

resource "aws_ecs_service" "gateway" {
  count = local.deploy_ecs_gw ? 1 : 0

  name            = "${var.name}-gateway"
  cluster         = aws_ecs_cluster.swarm[0].id
  task_definition = aws_ecs_task_definition.gateway[0].arn
  desired_count   = var.gateway_scaling.tasks
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = var.private_subnet_ids
    security_groups  = [aws_security_group.gateway[0].id]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.gateway[0].arn
    container_name   = "gateway"
    container_port   = 8080
  }

  depends_on = [aws_lb_listener.gateway]
}
