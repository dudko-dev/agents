variable "region" {
  description = "The region of everything here (e.g. eu-west-1)."
  type        = string
}

variable "name" {
  description = "The prefix of every resource name (the table, the queues, the functions, the roles, the secrets)."
  type        = string
  default     = "swarm"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,14}$", var.name))
    error_message = "A lower-case letter, then letters, digits or hyphens (at most 15)."
  }
}

variable "tags" {
  description = "Tags for every resource (beside app = <name>)."
  type        = map(string)
  default     = {}
}

# --- how it runs --------------------------------------------------------------------------------------

variable "deploy_compute" {
  description = "Create the functions and services (and the sweep's schedule). Leave false for the FIRST apply: they need the code uploaded and a value in each secret, which that first apply only makes room for."
  type        = bool
  default     = false
}

variable "worker_runtime" {
  description = "How the workers run: \"lambda\" (a function per queue, fed by an event source mapping - an attempt is one invocation, 15 minutes at most) or \"container\" (ECS Fargate tasks that poll the queues - no such limit, and no cold start)."
  type        = string
  default     = "lambda"

  validation {
    condition     = contains(["lambda", "container"], var.worker_runtime)
    error_message = "lambda or container."
  }
}

variable "gateway_runtime" {
  description = "How the gateway runs: \"lambda\" (a function behind a streaming Function URL: nothing to keep running, an event stream is an invocation of at most 15 minutes) or \"container\" (ECS Fargate behind an Application Load Balancer: the cheaper home of many long event streams)."
  type        = string
  default     = "lambda"

  validation {
    condition     = contains(["lambda", "container"], var.gateway_runtime)
    error_message = "lambda or container."
  }
}

variable "lambda_package" {
  description = "The functions' code: the path of the zip made from dist/lambda (README \"Deploying\"). Required when deploy_compute is true and a role runs on Lambda."
  type        = string
  default     = ""
}

variable "lambda_architecture" {
  description = "The functions' architecture (the package is JavaScript: it runs on both)."
  type        = string
  default     = "arm64"

  validation {
    condition     = contains(["arm64", "x86_64"], var.lambda_architecture)
    error_message = "arm64 or x86_64."
  }
}

variable "image_architecture" {
  description = "The architecture the image was BUILT for (ECS runs it as it is): X86_64 or ARM64."
  type        = string
  default     = "X86_64"

  validation {
    condition     = contains(["X86_64", "ARM64"], var.image_architecture)
    error_message = "X86_64 or ARM64."
  }
}

variable "image" {
  description = "The swarm's image (examples/swarm-aws/Dockerfile), by digest: <account>.dkr.ecr.<region>.amazonaws.com/<name>@sha256:... Required when deploy_compute is true and a role runs as a container."
  type        = string
  default     = ""
}

# --- the network (containers only) --------------------------------------------------------------------

variable "vpc_id" {
  description = "The VPC of the containers (a role that runs as a container needs one; Lambda needs none)."
  type        = string
  default     = ""
}

variable "private_subnet_ids" {
  description = "The subnets of the ECS tasks: private ones with a route out (a NAT gateway, or VPC endpoints for DynamoDB, SQS, ECR, Secrets Manager and CloudWatch Logs - and a way to the model's provider)."
  type        = list(string)
  default     = []
}

variable "public_subnet_ids" {
  description = "The subnets of the gateway's load balancer (two availability zones at least)."
  type        = list(string)
  default     = []
}

variable "certificate_arn" {
  description = "The ACM certificate of the gateway's load balancer (HTTPS). Required when the gateway runs as a container: bearer tokens never travel in clear."
  type        = string
  default     = ""
}

variable "gateway_ingress_cidrs" {
  description = "Who may reach the gateway's load balancer."
  type        = list(string)
  default     = ["0.0.0.0/0"]
}

# --- the gateway ----------------------------------------------------------------------------------------

variable "gateway_public" {
  description = "Lambda gateway: let anyone reach the Function URL (its bearer tokens are then its only lock). False: only principals IAM allows (AWS_IAM: requests must be signed) - put CloudFront or your own identity in front."
  type        = bool
  default     = true
}

variable "gateway_env" {
  description = "More environment variables of the gateway (README \"Configuration\"): CORS_ORIGINS, SESSION_IDLE_TIMEOUT_MS, SESSION_RETENTION_DAYS, ... Never a secret."
  type        = map(string)
  default     = {}
}

variable "gateway_scaling" {
  description = "The gateway's size. Lambda: `max_concurrency` invocations at once (every open event stream is one: the cap on open streams - reserved for the function, see reserve_concurrency), `memory_mb`. Container: `tasks` Fargate tasks of `cpu` / `memory_mb`, each with up to `streams` open event streams (SSE_MAX_CONNECTIONS)."
  type = object({
    max_concurrency = number
    memory_mb       = number
    tasks           = number
    cpu             = number
    streams         = number
  })
  default = {
    max_concurrency = 10
    memory_mb       = 512
    tasks           = 2
    cpu             = 256
    streams         = 200
  }
}

variable "reserve_concurrency" {
  description = "Lambda: reserve each function's concurrency - the gateway's gateway_scaling.max_concurrency, the turns' worker_scaling.max_turns, the control's worker_scaling.max_control. Then the gateway's open streams are capped and cannot take the account's concurrency from the worker (a holder of the API token could otherwise open streams until the account throttles every function). The account needs that much plus 100 unreserved; a new account's limit may be far lower - false there reserves nothing, and nothing but the account caps the gateway (README, Lambda or containers)."
  type        = bool
  default     = true

  validation {
    condition     = !var.reserve_concurrency || var.gateway_scaling.max_concurrency >= 1
    error_message = "With reserve_concurrency, gateway_scaling.max_concurrency is at least 1."
  }
}

# --- the worker -----------------------------------------------------------------------------------------

variable "worker_env" {
  description = "More environment variables of the worker: AGENT_PROVIDER_TYPE, AGENT_MODEL, AGENT_TOOL_APPROVAL, AGENT_DECISION_MODEL / _THRESHOLD / _TIMEOUT_MS, SUBAGENTS, PIPELINES, LIMITER_*, ... Never a secret (MCP_SERVERS with a token in its headers is one: see worker_secret_ids)."
  type        = map(string)
  default     = {}
}

variable "worker_secret_ids" {
  description = "More secrets of the worker, as variable name -> the ARN of an existing Secrets Manager secret. The names the app reads from Secrets Manager: MCP_SERVERS, AGENT_DECISION_API_KEY (the key of AGENT_DECISION_MODEL's provider when it is not the agent's) - AGENT_API_KEY is made here."
  type        = map(string)
  default     = {}

  validation {
    condition     = alltrue([for name in keys(var.worker_secret_ids) : contains(["MCP_SERVERS", "AGENT_DECISION_API_KEY"], name)])
    error_message = "Only MCP_SERVERS and AGENT_DECISION_API_KEY: the app reads no other secret by id (src/secrets.ts)."
  }
}

variable "worker_scaling" {
  description = "The worker's size. `max_turns`: the most attempts that run at once over the whole deployment (Lambda: the turns mapping's maximum concurrency; containers: tasks x turns_per_task). `max_control`: the same for control messages on Lambda. Containers: `tasks` Fargate tasks of `cpu` / `memory_mb`, each running `turns_per_task` attempts and `control_per_task` control messages at once."
  type = object({
    max_turns        = number
    max_control      = number
    memory_mb        = number
    tasks            = number
    cpu              = number
    turns_per_task   = number
    control_per_task = number
  })
  default = {
    max_turns        = 50
    max_control      = 10
    memory_mb        = 1024
    tasks            = 2
    cpu              = 512
    turns_per_task   = 10
    control_per_task = 10
  }

  validation {
    condition     = var.worker_scaling.max_turns >= 2 && var.worker_scaling.max_control >= 2
    error_message = "An event source mapping's maximum concurrency is at least 2."
  }
}

variable "turn_timeout_ms" {
  description = "TURN_TIMEOUT_MS: one attempt of a turn. On Lambda at most 840000 (an invocation ends at 15 minutes); a container may take longer."
  type        = number
  default     = null
}

variable "max_receive_count" {
  description = "After this many receives a message goes to its queue's dead-letter queue: the end of a message nobody can take. NOT the count of a phase's attempts (TURN_MAX_ATTEMPTS, counted in DynamoDB): a delivery told `busy` is a receive too, so keep this well above it."
  type        = number
  default     = 20
}

variable "sweep_schedule" {
  description = "How often the sweep runs (EventBridge Scheduler's finest rate is a minute): the net under effects, timers and retention a process or a message lost - and what runs a session's deadline that is further away than a message can be delayed."
  type        = string
  default     = "rate(1 minute)"
}

# --- the data -------------------------------------------------------------------------------------------

variable "table_deletion_protection" {
  description = "Refuse to delete the table (the conversations) with `terraform destroy`."
  type        = bool
  default     = true
}

variable "point_in_time_recovery" {
  description = "Continuous backups of the table (35 days)."
  type        = bool
  default     = true
}

variable "operator_role_arns" {
  description = "Roles (ARNs) that may also put a message on the two queues - an operator's, to move messages back from a dead-letter queue (`aws sqs start-message-move-task`: the move sends as the role that started it, and the queues deny every other sender). Empty: nobody but the swarm; a message in a dead-letter queue is then looked at, not moved back. Whoever is named here can start work in the swarm."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for arn in var.operator_role_arns : can(regex("^arn:aws[a-z-]*:iam::[0-9]{12}:role/", arn))])
    error_message = "operator_role_arns names IAM roles by ARN."
  }
}

variable "kms_key_arn" {
  description = "A customer managed KMS key for the table, the queues, the secrets, the image repository and the logs. Empty: AWS's own keys (everything is encrypted at rest either way). The roles made here get what they need of it; the KEY's own policy is yours and must let CloudWatch Logs use it (README, Deploying) - or the log groups cannot be made."
  type        = string
  default     = ""
}

variable "log_retention_days" {
  description = "How long CloudWatch keeps the logs."
  type        = number
  default     = 30
}
