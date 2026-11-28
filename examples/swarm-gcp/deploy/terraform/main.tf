data "google_project" "this" {
  project_id = var.project_id
}

locals {
  # A Cloud Run service's URL is known before the service exists (the deterministic form), so the
  # worker can be told its own URL - where its tasks go, and what their OIDC tokens are for -
  # without a second apply.
  worker_service  = "${var.name}-worker"
  gateway_service = "${var.name}-gateway"
  worker_url      = "https://${local.worker_service}-${data.google_project.this.number}.${var.region}.run.app"

  # The requests a worker instance takes BESIDE its attempts: the control queue's (a pipeline's
  # next step, a timer), the sweep's, a second delivery that is told `busy`. An instance whose
  # every slot holds an attempt (up to 30 minutes each) would keep them all waiting.
  worker_control_headroom = 10

  queue_turns   = "${var.name}-turns"
  queue_control = "${var.name}-control"

  # What both services need to find Firestore and Cloud Tasks (src/config.ts: platformConfig).
  platform_env = {
    GOOGLE_CLOUD_PROJECT      = var.project_id
    FIRESTORE_DATABASE        = google_firestore_database.swarm.name
    FIRESTORE_PREFIX          = var.firestore_prefix
    CLOUD_TASKS_LOCATION      = var.region
    CLOUD_TASKS_QUEUE_TURNS   = google_cloud_tasks_queue.turns.name
    CLOUD_TASKS_QUEUE_CONTROL = google_cloud_tasks_queue.control.name
    WORKER_URL                = local.worker_url
    WORKER_AUTH               = "oidc"
    TASKS_SERVICE_ACCOUNT     = google_service_account.tasks.email
    WORKER_OIDC_AUDIENCE      = local.worker_url
  }
}

# --- the APIs ---------------------------------------------------------------------------------------

resource "google_project_service" "apis" {
  for_each = toset([
    "artifactregistry.googleapis.com",
    "cloudscheduler.googleapis.com",
    "cloudtasks.googleapis.com",
    "firebaserules.googleapis.com",
    "firestore.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
  ])

  project            = var.project_id
  service            = each.value
  disable_on_destroy = false
}

# --- the image's home ---------------------------------------------------------------------------------

resource "google_artifact_registry_repository" "images" {
  project       = var.project_id
  location      = var.region
  repository_id = var.name
  format        = "DOCKER"
  description   = "The agent swarm's image (examples/swarm-gcp/Dockerfile)."

  depends_on = [google_project_service.apis]
}
