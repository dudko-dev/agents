# Cloud Tasks: what drives the work. Two queues, so that a crowd of long attempts never holds a
# timer or a pipeline's next step back IN THE QUEUE. They share the worker service all the same:
# what keeps a control task from waiting behind attempts there is the service's request
# concurrency, set above the attempts an instance runs (run.tf: worker_control_headroom).

# Attempts of turns and children: one task = one `agent.run` attempt, a request of up to 30
# minutes. The queue's limits are the deployment's back-pressure AND its spending cap.
resource "google_cloud_tasks_queue" "turns" {
  project  = var.project_id
  location = var.region
  name     = local.queue_turns

  rate_limits {
    max_dispatches_per_second = var.turns_per_second
    # No more attempts at once than the workers run (an instance refuses the ones above its
    # WORKER_MAX_CONCURRENT_TURNS with a 429, uncounted).
    max_concurrent_dispatches = var.worker_scaling.max_instances * var.worker_scaling.concurrency
  }

  retry_config {
    # The attempts of a PHASE are the session's own count (TURN_MAX_ATTEMPTS): the worker answers
    # 2xx once they ran out. This is how long the queue keeps trying when the worker cannot be
    # reached at all; a task it drops is enqueued again by the session's watchdog.
    max_attempts  = 100
    min_backoff   = "1s"
    max_backoff   = "60s"
    max_doublings = 6
  }

  depends_on = [google_project_service.apis]
}

# Pipeline steps and timers: short requests, never given up.
resource "google_cloud_tasks_queue" "control" {
  project  = var.project_id
  location = var.region
  name     = local.queue_control

  rate_limits {
    max_dispatches_per_second = 100
    max_concurrent_dispatches = 100
  }

  retry_config {
    max_attempts  = -1
    min_backoff   = "1s"
    max_backoff   = "60s"
    max_doublings = 6
  }

  depends_on = [google_project_service.apis]
}

# The sweep, every minute: effects a process could not make, timers that never came, ended
# sessions past their retention (src/host.ts: sweep). Signed like a task; checked like one.
resource "google_cloud_scheduler_job" "sweep" {
  count = var.deploy_services ? 1 : 0

  project          = var.project_id
  region           = var.region
  name             = "${var.name}-sweep"
  description      = "The agent swarm's sweep: the net under what a process or a task lost."
  schedule         = var.sweep_schedule
  time_zone        = "Etc/UTC"
  attempt_deadline = "300s"

  retry_config {
    retry_count = 0
  }

  http_target {
    http_method = "POST"
    uri         = "${local.worker_url}/tasks/sweep"

    oidc_token {
      service_account_email = google_service_account.tasks.email
      audience              = local.worker_url
    }
  }

  depends_on = [google_cloud_run_v2_service.worker]
}
