# Firestore, Native mode: the swarm's whole state. A database of its own: its indexes, its TTL
# policies and its rules apply to nothing else in the project.
resource "google_firestore_database" "swarm" {
  project     = var.project_id
  name        = var.firestore_database
  location_id = var.firestore_location
  type        = "FIRESTORE_NATIVE"

  # A transaction that meets another waits for it (the session's transitions are transactions on
  # its document; src/firestore.ts).
  concurrency_mode            = "PESSIMISTIC"
  app_engine_integration_mode = "DISABLED"

  # Seven days of history to recover a mistake from.
  point_in_time_recovery_enablement = "POINT_IN_TIME_RECOVERY_ENABLED"
  delete_protection_state           = var.firestore_delete_protection ? "DELETE_PROTECTION_ENABLED" : "DELETE_PROTECTION_DISABLED"
  deletion_policy                   = var.firestore_delete_protection ? "ABANDON" : "DELETE"

  depends_on = [google_project_service.apis]
}

# The one composite index: a session's subagent / pipeline calls, oldest first
# (src/store.ts: parkedAnsweredBy). Every other query is by document, by one field, or by
# equalities only. Keep deploy/firestore.indexes.json the same (tests/deploy.test.ts compares).
resource "google_firestore_index" "parked_calls" {
  project     = var.project_id
  database    = google_firestore_database.swarm.name
  collection  = "parked"
  query_scope = "COLLECTION"

  fields {
    field_path = "answeredBy"
    order      = "ASCENDING"
  }

  fields {
    field_path = "ord"
    order      = "ASCENDING"
  }
}

# Fields that are never queried and may be large (an event's JSON, a value's text): no index
# entries for them - an index entry is written, stored and billed with every document.
locals {
  unindexed_fields = {
    "events.json"     = { collection = "events", field = "json" }
    "blobs.text"      = { collection = "blobs", field = "text" }
    "parts.text"      = { collection = "parts", field = "text" }
    "runs.snap"       = { collection = "runs", field = "snap" }
    "journal.text"    = { collection = "journal", field = "text" }
    "parked.item"     = { collection = "parked", field = "item" }
    "outbox.body"     = { collection = "outbox", field = "body" }
    "settled.outcome" = { collection = "settled", field = "outcome" }
  }

  # Housekeeping by Firestore's TTL: a lease nobody released (its worker died) and a limiter
  # bucket nobody drew from. NOT the sessions: a TTL deletes one document, never what is under
  # it - an ended session is deleted whole by the swarm itself (README "Retention").
  ttl_fields = {
    "leases.gcAt"  = { collection = "leases", field = "gcAt" }
    "limiter.gcAt" = { collection = "${var.firestore_prefix}_limiter", field = "gcAt" }
  }
}

resource "google_firestore_field" "unindexed" {
  for_each = local.unindexed_fields

  project    = var.project_id
  database   = google_firestore_database.swarm.name
  collection = each.value.collection
  field      = each.value.field

  # No index at all.
  index_config {}
}

resource "google_firestore_field" "ttl" {
  for_each = local.ttl_fields

  project    = var.project_id
  database   = google_firestore_database.swarm.name
  collection = each.value.collection
  field      = each.value.field

  ttl_config {}
}

# Security rules: the database is the servers' alone. Service accounts are not subject to rules
# (IAM decides for them); every client SDK is, and is refused everything.
resource "google_firebaserules_ruleset" "deny_all" {
  project = var.project_id

  source {
    files {
      name    = "firestore.rules"
      content = file("${path.module}/../firestore.rules")
    }
  }

  depends_on = [google_project_service.apis]
}

resource "google_firebaserules_release" "firestore" {
  project      = var.project_id
  name         = "cloud.firestore/${google_firestore_database.swarm.name}"
  ruleset_name = google_firebaserules_ruleset.deny_all.name

  lifecycle {
    replace_triggered_by = [google_firebaserules_ruleset.deny_all]
  }
}
