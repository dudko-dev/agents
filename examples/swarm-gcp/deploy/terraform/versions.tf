# The swarm on Google Cloud: the project-level infrastructure. The OWNER applies it
# (README "Deploying"); nothing in this repository runs `terraform apply`.
terraform {
  required_version = ">= 1.9.0"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.50"
    }
  }

  # A remote backend is the owner's choice (a GCS bucket with versioning is the usual one):
  #   backend "gcs" { bucket = "<your state bucket>" prefix = "swarm" }
}

provider "google" {
  project = var.project_id
  region  = var.region
}
