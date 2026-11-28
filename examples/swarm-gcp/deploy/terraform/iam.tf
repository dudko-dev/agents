# Three identities, each with what it needs and nothing more:
#
#   gateway   reads and writes the swarm's database, enqueues tasks, reads its tokens
#   worker    the same, plus reading a task's state (the watchdog) and its own secrets
#   tasks     the identity Cloud Tasks and Cloud Scheduler sign their requests with - its ONE
#             permission is to invoke the worker. Nobody holds a key of it.

resource "google_service_account" "gateway" {
  project      = var.project_id
  account_id   = "${var.name}-gateway"
  display_name = "Agent swarm: the gateway"
}

resource "google_service_account" "worker" {
  project      = var.project_id
  account_id   = "${var.name}-worker"
  display_name = "Agent swarm: the worker"
}

resource "google_service_account" "tasks" {
  project      = var.project_id
  account_id   = "${var.name}-tasks"
  display_name = "Agent swarm: the caller of the worker (Cloud Tasks, Cloud Scheduler)"
}

locals {
  runtime_accounts = {
    gateway = google_service_account.gateway.member
    worker  = google_service_account.worker.member
  }
  queues = {
    turns   = google_cloud_tasks_queue.turns.name
    control = google_cloud_tasks_queue.control.name
  }
  # Every (runtime account, queue) pair.
  account_queues = {
    for pair in setproduct(keys(local.runtime_accounts), keys(local.queues)) :
    "${pair[0]}.${pair[1]}" => { account = pair[0], queue = pair[1] }
  }
}

# Firestore: documents of the swarm's database only (a condition on the database's name).
resource "google_project_iam_member" "firestore" {
  for_each = local.runtime_accounts

  project = var.project_id
  role    = "roles/datastore.user"
  member  = each.value

  condition {
    title       = "${var.name}-database-only"
    description = "The agent swarm's Firestore database, and no other."
    expression  = "resource.name == \"${google_firestore_database.swarm.id}\" || resource.name.startsWith(\"${google_firestore_database.swarm.id}/\")"
  }
}

# Cloud Tasks: create tasks on the swarm's two queues, and no other.
resource "google_cloud_tasks_queue_iam_member" "enqueuer" {
  for_each = local.account_queues

  project  = var.project_id
  location = var.region
  name     = local.queues[each.value.queue]
  role     = "roles/cloudtasks.enqueuer"
  member   = local.runtime_accounts[each.value.account]
}

# The watchdog asks whether a task is still there (tasks.get).
resource "google_cloud_tasks_queue_iam_member" "viewer" {
  for_each = local.queues

  project  = var.project_id
  location = var.region
  name     = each.value
  role     = "roles/cloudtasks.viewer"
  member   = google_service_account.worker.member
}

# A task carries an OIDC token of the `tasks` account: whoever creates the task must be allowed
# to act as it - the two runtime accounts, on that one account.
resource "google_service_account_iam_member" "act_as_tasks" {
  for_each = local.runtime_accounts

  service_account_id = google_service_account.tasks.name
  role               = "roles/iam.serviceAccountUser"
  member             = each.value
}

# --- the secrets: made here, filled by the owner ------------------------------------------------------

# Terraform never sees a secret's value (it would be in the state): it makes the secret, the
# owner adds a version (`gcloud secrets versions add`), the services read `latest`.
resource "google_secret_manager_secret" "gateway_tokens" {
  project   = var.project_id
  secret_id = "${var.name}-gateway-tokens"

  replication {
    auto {}
  }

  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret" "agent_api_key" {
  project   = var.project_id
  secret_id = "${var.name}-agent-api-key"

  replication {
    auto {}
  }

  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_iam_member" "gateway_tokens" {
  project   = var.project_id
  secret_id = google_secret_manager_secret.gateway_tokens.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.gateway.member
}

resource "google_secret_manager_secret_iam_member" "agent_api_key" {
  project   = var.project_id
  secret_id = google_secret_manager_secret.agent_api_key.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.worker.member
}

# Secrets the owner made and named in worker_secret_env.
resource "google_secret_manager_secret_iam_member" "worker_extra" {
  for_each = var.worker_secret_env

  project   = var.project_id
  secret_id = each.value
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.worker.member
}
