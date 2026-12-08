variable "project_id" {
  description = "The Google Cloud project."
  type        = string
}

variable "region" {
  description = "The region of the Cloud Run services, the Cloud Tasks queues and the scheduler job (e.g. europe-west1)."
  type        = string
}

variable "firestore_location" {
  description = "The Firestore database's location: a region (europe-west1) or a multi-region (eur3, nam5). It cannot be changed later."
  type        = string
}

variable "firestore_database" {
  description = "The Firestore database of the swarm: one of its own, so that its indexes, its TTL policies and its rules (which deny every client) apply to nothing else."
  type        = string
  default     = "swarm"
}

variable "firestore_prefix" {
  description = "FIRESTORE_PREFIX: the prefix of the swarm's top-level collections (<prefix>_sessions, <prefix>_limiter)."
  type        = string
  default     = "swarm"

  validation {
    condition     = can(regex("^[a-z][a-z0-9_]{0,31}$", var.firestore_prefix))
    error_message = "A lower-case letter, then letters, digits or underscores (at most 32)."
  }
}

variable "name" {
  description = "The prefix of every resource name (services, queues, service accounts, secrets)."
  type        = string
  default     = "swarm"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,14}$", var.name))
    error_message = "A lower-case letter, then letters, digits or hyphens (at most 15)."
  }
}

variable "deploy_services" {
  description = "Create the Cloud Run services and the scheduler job. Leave false for the FIRST apply: the services need the image pushed and a version of each secret, which that first apply only makes room for."
  type        = bool
  default     = false
}

variable "image" {
  description = "The swarm's image (examples/swarm-gcp/Dockerfile), by digest: <region>-docker.pkg.dev/<project>/<name>/agent-swarm-gcp@sha256:... Required when deploy_services is true."
  type        = string
  default     = ""
}

variable "gateway_public" {
  description = "Let anyone reach the gateway's URL (its bearer tokens are then its only lock). False: only principals with roles/run.invoker - put a load balancer or your own identity in front."
  type        = bool
  default     = true
}

variable "worker_ingress" {
  description = "The worker's ingress. INGRESS_TRAFFIC_INTERNAL_ONLY: reachable from this project's Cloud Tasks and Cloud Scheduler (and its VPC) only - never from the internet."
  type        = string
  default     = "INGRESS_TRAFFIC_INTERNAL_ONLY"

  validation {
    condition     = contains(["INGRESS_TRAFFIC_INTERNAL_ONLY", "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER", "INGRESS_TRAFFIC_ALL"], var.worker_ingress)
    error_message = "One of Cloud Run's ingress settings."
  }
}

variable "gateway_env" {
  description = "More environment variables of the gateway (README \"Configuration\"): CORS_ORIGINS, SESSION_IDLE_TIMEOUT_MS, SESSION_RETENTION_DAYS, ... Never a secret."
  type        = map(string)
  default     = {}
}

variable "worker_env" {
  description = "More environment variables of the worker: AGENT_PROVIDER_TYPE, AGENT_MODEL, AGENT_TOOL_APPROVAL, AGENT_DECISION_MODEL / _THRESHOLD / _TIMEOUT_MS, SUBAGENTS, PIPELINES, LIMITER_*, ... Never a secret (MCP_SERVERS with a token in its headers is one: see worker_secret_env)."
  type        = map(string)
  default     = {}
}

variable "worker_secret_env" {
  description = "More secrets of the worker, as environment variable -> Secret Manager secret id (an existing secret; its latest version is read). E.g. { MCP_SERVERS = \"swarm-mcp-servers\", AGENT_DECISION_API_KEY = \"swarm-decision-key\" }."
  type        = map(string)
  default     = {}
}

variable "gateway_scaling" {
  description = "The gateway's instances and the requests one takes at once (every open event stream is one: keep SSE_MAX_CONNECTIONS at or under it)."
  type = object({
    min_instances = number
    max_instances = number
    concurrency   = number
  })
  default = {
    min_instances = 0
    max_instances = 4
    concurrency   = 250
  }
}

variable "worker_scaling" {
  description = "The worker's instances and the attempts one runs at once (WORKER_MAX_CONCURRENT_TURNS is set to it; the service's request concurrency is this plus 10, for control tasks and the sweep). max_instances x concurrency is the most turns that run at a time - and the turns queue is capped to it."
  type = object({
    min_instances = number
    max_instances = number
    concurrency   = number
    cpu           = string
    memory        = string
  })
  default = {
    min_instances = 0
    max_instances = 5
    concurrency   = 10
    cpu           = "1"
    memory        = "1Gi"
  }
}

variable "turns_per_second" {
  description = "The most attempts Cloud Tasks starts in a second, over the whole deployment: what a flood of messages can cost in model calls per second."
  type        = number
  default     = 5
}

variable "sweep_schedule" {
  description = "How often the sweep runs (cron, Cloud Scheduler's finest is a minute): the net under effects, timers and retention a process or a task lost."
  type        = string
  default     = "* * * * *"
}

variable "firestore_delete_protection" {
  description = "Refuse to delete the database (the conversations) with `terraform destroy`."
  type        = bool
  default     = true
}
