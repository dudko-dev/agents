# The swarm on AWS: the account-level infrastructure. The OWNER applies it (README "Deploying");
# nothing in this repository runs `terraform plan` or `terraform apply`.
terraform {
  required_version = ">= 1.9.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.74"
    }
  }

  # A remote backend is the owner's choice (an S3 bucket with versioning and a lock is the usual
  # one):
  #   backend "s3" { bucket = "<your state bucket>" key = "swarm/terraform.tfstate" region = "..." }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = merge({ app = var.name }, var.tags)
  }
}
