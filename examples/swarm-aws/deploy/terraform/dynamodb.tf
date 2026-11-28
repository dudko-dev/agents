# One table for everything of every session (src/dynamo.ts has the keys): a partition per session,
# on-demand capacity (a session's load comes in bursts and goes to zero).
resource "aws_dynamodb_table" "swarm" {
  name         = var.name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "pk"
  range_key    = "sk"

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }

  # The sweep's index. SPARSE: only a session's own item carries `sweep` and `due`, and only while
  # something of the session is due (an outbox to drain, a timer, its retention) - so the index is
  # as large as the work that is waiting, not as the table. Keys only: the sweep reads the
  # session's item itself.
  attribute {
    name = "sweep"
    type = "S"
  }

  attribute {
    name = "due"
    type = "N"
  }

  global_secondary_index {
    name            = "sweep"
    projection_type = "KEYS_ONLY"

    key_schema {
      attribute_name = "sweep"
      key_type       = "HASH"
    }

    key_schema {
      attribute_name = "due"
      key_type       = "RANGE"
    }
  }

  # Housekeeping only: a lease nobody released (its worker died) and a limiter bucket nobody draws
  # from. A session's items are deleted by the sweep at its retention (README "Retention"), not by
  # TTL - they carry no `ttl`.
  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = var.point_in_time_recovery
  }

  server_side_encryption {
    enabled     = local.kms != null
    kms_key_arn = local.kms
  }

  deletion_protection_enabled = var.table_deletion_protection
}
