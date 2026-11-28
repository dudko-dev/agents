output "image_repository" {
  description = "Where to push the image: <this>/agent-swarm-gcp."
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.images.repository_id}"
}

output "worker_url" {
  description = "The worker's URL as the services are told it (WORKER_URL, the OIDC audience): the deterministic form, built from the project's number."
  value       = local.worker_url
}

output "worker_service_urls" {
  description = "Every URL Cloud Run serves the worker at. worker_url must be one of them (its `uri` alone is the other, hashed form): see worker_url_served."
  value       = var.deploy_services ? google_cloud_run_v2_service.worker[0].urls : null
}

output "worker_url_served" {
  description = "Whether Cloud Run serves the worker at worker_url. False: tasks go to an address that is not the worker's - set WORKER_URL / WORKER_OIDC_AUDIENCE by hand from worker_service_urls."
  value       = var.deploy_services ? contains(google_cloud_run_v2_service.worker[0].urls, local.worker_url) : null
}

output "gateway_url" {
  description = "The API's URL."
  value       = var.deploy_services ? google_cloud_run_v2_service.gateway[0].uri : null
}

output "secrets_to_fill" {
  description = "Add a version to each before the services are deployed (README \"Deploying\")."
  value = [
    google_secret_manager_secret.gateway_tokens.secret_id,
    google_secret_manager_secret.agent_api_key.secret_id,
  ]
}

output "service_accounts" {
  description = "The identities: the gateway's, the worker's, and the one tasks are signed as."
  value = {
    gateway = google_service_account.gateway.email
    worker  = google_service_account.worker.email
    tasks   = google_service_account.tasks.email
  }
}

output "firestore_database" {
  value = google_firestore_database.swarm.name
}
