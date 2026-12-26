# AgentDeck team server on Google Cloud: Cloud Run (HTTPS, scales to zero) + Cloud SQL Postgres.
# Secrets live in Secret Manager. Use ./deploy.sh rather than terraform directly: it builds the image first.

terraform {
  required_version = ">= 1.6"
  required_providers {
    google = { source = "hashicorp/google", version = "~> 6.0" }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }
}

variable "project" {
  type        = string
  description = "GCP project id"
}
variable "region" {
  type    = string
  default = "europe-west1"
}
variable "image" {
  type        = string
  default     = ""
  description = "Server image; deploy.sh builds and passes it. Empty = create the registry only."
}
variable "team_name" {
  type    = string
  default = "AgentDeck team"
}
variable "db_tier" {
  type    = string
  default = "db-f1-micro"
}
variable "deletion_protection" {
  type    = bool
  default = true
}

provider "google" {
  project = var.project
  region  = var.region
}

locals {
  services = ["run.googleapis.com", "sqladmin.googleapis.com", "secretmanager.googleapis.com", "artifactregistry.googleapis.com", "cloudbuild.googleapis.com"]
}

resource "google_project_service" "apis" {
  for_each           = toset(local.services)
  service            = each.value
  disable_on_destroy = false
}

resource "google_artifact_registry_repository" "agentdeck" {
  repository_id = "agentdeck"
  format        = "DOCKER"
  location      = var.region
  depends_on    = [google_project_service.apis]
}

resource "random_password" "db" {
  length  = 32
  special = false
}
resource "random_password" "team_token" {
  length  = 40
  special = false
}

# A public address with no authorized networks: only the IAM-authorized connector gets in. A private address needs a VPC connector, which costs money.
#trivy:ignore:AVD-GCP-0017
resource "google_sql_database_instance" "db" {
  name                = "agentdeck"
  database_version    = "POSTGRES_17"
  region              = var.region
  deletion_protection = var.deletion_protection
  settings {
    tier    = var.db_tier
    edition = "ENTERPRISE"
    backup_configuration { enabled = true }
    database_flags {
      name  = "log_checkpoints"
      value = "on"
    }
    database_flags {
      name  = "log_connections"
      value = "on"
    }
    database_flags {
      name  = "log_disconnections"
      value = "on"
    }
    database_flags {
      name  = "log_lock_waits"
      value = "on"
    }
    database_flags {
      name  = "log_temp_files"
      value = "0"
    }
    ip_configuration {
      # Reached only through the IAM-authorized Cloud SQL connector; no authorized networks.
      ipv4_enabled = true
      ssl_mode     = "ENCRYPTED_ONLY"
    }
  }
  depends_on = [google_project_service.apis]
}

resource "google_sql_database" "agentdeck" {
  name     = "agentdeck"
  instance = google_sql_database_instance.db.name
}

resource "google_sql_user" "agentdeck" {
  name     = "agentdeck"
  instance = google_sql_database_instance.db.name
  password = random_password.db.result
}

resource "google_secret_manager_secret" "team_token" {
  secret_id = "agentdeck-team-token"
  replication {
    auto {}
  }
  depends_on = [google_project_service.apis]
}
resource "google_secret_manager_secret_version" "team_token" {
  secret      = google_secret_manager_secret.team_token.id
  secret_data = random_password.team_token.result
}

resource "google_secret_manager_secret" "database_url" {
  secret_id = "agentdeck-database-url"
  replication {
    auto {}
  }
  depends_on = [google_project_service.apis]
}
resource "google_secret_manager_secret_version" "database_url" {
  secret = google_secret_manager_secret.database_url.id
  # Cloud Run mounts the Cloud SQL connector as a unix socket.
  secret_data = "postgres://agentdeck:${random_password.db.result}@/agentdeck?host=/cloudsql/${google_sql_database_instance.db.connection_name}"
}

resource "google_service_account" "server" {
  account_id   = "agentdeck-server"
  display_name = "AgentDeck team server"
}
resource "google_project_iam_member" "sql_client" {
  project = var.project
  role    = "roles/cloudsql.client"
  member  = "serviceAccount:${google_service_account.server.email}"
}
resource "google_secret_manager_secret_iam_member" "read" {
  for_each  = { token = google_secret_manager_secret.team_token.id, db = google_secret_manager_secret.database_url.id }
  secret_id = each.value
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.server.email}"
}

resource "google_cloud_run_v2_service" "server" {
  count               = var.image == "" ? 0 : 1
  name                = "agentdeck"
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = false
  template {
    service_account = google_service_account.server.email
    scaling {
      min_instance_count = 0
      max_instance_count = 2
    }
    volumes {
      name = "cloudsql"
      cloud_sql_instance {
        instances = [google_sql_database_instance.db.connection_name]
      }
    }
    containers {
      image = var.image
      ports {
        container_port = 8787
      }
      env {
        name  = "AGENTDECK_KIND"
        value = "gcp"
      }
      env {
        name  = "TEAM_NAME"
        value = var.team_name
      }
      env {
        name = "TEAM_TOKEN"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.team_token.secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "DATABASE_URL"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.database_url.secret_id
            version = "latest"
          }
        }
      }
      volume_mounts {
        name       = "cloudsql"
        mount_path = "/cloudsql"
      }
      startup_probe {
        http_get {
          path = "/health"
        }
      }
    }
  }
  depends_on = [
    google_secret_manager_secret_iam_member.read,
    google_project_iam_member.sql_client,
    google_secret_manager_secret_version.team_token,
    google_secret_manager_secret_version.database_url,
  ]
}

# The server checks the team token itself, so the HTTPS endpoint is public.
resource "google_cloud_run_v2_service_iam_member" "public" {
  count    = var.image == "" ? 0 : 1
  name     = google_cloud_run_v2_service.server[0].name
  location = var.region
  role     = "roles/run.invoker"
  member   = "allUsers"
}

output "registry" {
  value = "${var.region}-docker.pkg.dev/${var.project}/${google_artifact_registry_repository.agentdeck.repository_id}"
}
output "url" {
  value = var.image == "" ? "" : google_cloud_run_v2_service.server[0].uri
}
output "team_token" {
  value     = random_password.team_token.result
  sensitive = true
}
