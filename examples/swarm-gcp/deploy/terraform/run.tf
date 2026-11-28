# The two Cloud Run services, from one image (the role is the argument). Created when
# deploy_services is true: by then the image is pushed and each secret has a version.

resource "google_cloud_run_v2_service" "gateway" {
  count = var.deploy_services ? 1 : 0

  project             = var.project_id
  location            = var.region
  name                = local.gateway_service
  description         = "Agent swarm: the HTTP API and its event streams."
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false

  template {
    service_account = google_service_account.gateway.email
    # An event stream is one request: the longest Cloud Run allows. Clients reconnect with
    # Last-Event-ID.
    timeout                          = "3600s"
    max_instance_request_concurrency = var.gateway_scaling.concurrency
    execution_environment            = "EXECUTION_ENVIRONMENT_GEN2"

    scaling {
      min_instance_count = var.gateway_scaling.min_instances
      max_instance_count = var.gateway_scaling.max_instances
    }

    containers {
      image = var.image
      args  = ["gateway"]

      ports {
        container_port = 8080
      }

      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
        # CPU only while a request is open (an event stream is one).
        cpu_idle = true
      }

      dynamic "env" {
        for_each = merge(
          { SSE_MAX_CONNECTIONS = tostring(var.gateway_scaling.concurrency - 50) },
          var.gateway_env,
          local.platform_env,
        )
        content {
          name  = env.key
          value = env.value
        }
      }

      env {
        name = "GATEWAY_TOKENS"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.gateway_tokens.secret_id
            version = "latest"
          }
        }
      }

      startup_probe {
        http_get {
          path = "/healthz"
        }
        period_seconds    = 2
        failure_threshold = 30
      }

      liveness_probe {
        http_get {
          path = "/healthz"
        }
        period_seconds = 30
      }
    }
  }

  depends_on = [
    google_secret_manager_secret_iam_member.gateway_tokens,
    google_project_iam_member.firestore,
  ]

  lifecycle {
    precondition {
      condition     = can(regex("@sha256:[0-9a-f]{64}$", var.image))
      error_message = "Set `image` to the pushed image BY DIGEST (…@sha256:…): a tag can be moved under a running service."
    }
  }
}

# The gateway's URL is public unless gateway_public is false: its bearer tokens are its lock.
resource "google_cloud_run_v2_service_iam_member" "gateway_public" {
  count = var.deploy_services && var.gateway_public ? 1 : 0

  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.gateway[0].name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

resource "google_cloud_run_v2_service" "worker" {
  count = var.deploy_services ? 1 : 0

  project     = var.project_id
  location    = var.region
  name        = local.worker_service
  description = "Agent swarm: Cloud Tasks' target - turn attempts, pipeline steps, timers."
  # Not from the internet: this project's Cloud Tasks and Cloud Scheduler only.
  ingress             = var.worker_ingress
  deletion_protection = false

  template {
    service_account = google_service_account.worker.email
    # An attempt is one request: Cloud Tasks gives one 30 minutes.
    timeout = "1860s"
    # Attempts (WORKER_MAX_CONCURRENT_TURNS below, enforced by the worker itself) plus room for
    # the short requests that must get through while every attempt slot is taken.
    max_instance_request_concurrency = var.worker_scaling.concurrency + local.worker_control_headroom
    execution_environment            = "EXECUTION_ENVIRONMENT_GEN2"

    scaling {
      min_instance_count = var.worker_scaling.min_instances
      max_instance_count = var.worker_scaling.max_instances
    }

    containers {
      image = var.image
      args  = ["worker"]

      ports {
        container_port = 8080
      }

      resources {
        limits = {
          cpu    = var.worker_scaling.cpu
          memory = var.worker_scaling.memory
        }
        # CPU only while a request is open: an attempt's is, for as long as it runs.
        cpu_idle = true
      }

      dynamic "env" {
        for_each = merge(
          { WORKER_MAX_CONCURRENT_TURNS = tostring(var.worker_scaling.concurrency) },
          var.worker_env,
          local.platform_env,
        )
        content {
          name  = env.key
          value = env.value
        }
      }

      env {
        name = "AGENT_API_KEY"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.agent_api_key.secret_id
            version = "latest"
          }
        }
      }

      dynamic "env" {
        for_each = var.worker_secret_env
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = env.value
              version = "latest"
            }
          }
        }
      }

      startup_probe {
        http_get {
          path = "/healthz"
        }
        period_seconds    = 2
        failure_threshold = 30
      }

      liveness_probe {
        http_get {
          path = "/healthz"
        }
        period_seconds = 30
      }
    }
  }

  depends_on = [
    google_secret_manager_secret_iam_member.agent_api_key,
    google_secret_manager_secret_iam_member.worker_extra,
    google_project_iam_member.firestore,
  ]

  lifecycle {
    precondition {
      condition     = can(regex("@sha256:[0-9a-f]{64}$", var.image))
      error_message = "Set `image` to the pushed image BY DIGEST (…@sha256:…): a tag can be moved under a running service."
    }
  }
}

# Who may invoke the worker: the `tasks` account - what Cloud Tasks and Cloud Scheduler sign
# their requests as - and nobody else. Never allUsers.
resource "google_cloud_run_v2_service_iam_member" "worker_invoker" {
  count = var.deploy_services ? 1 : 0

  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.worker[0].name
  role     = "roles/run.invoker"
  member   = google_service_account.tasks.member
}
