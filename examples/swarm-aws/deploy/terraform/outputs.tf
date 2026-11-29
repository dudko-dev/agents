output "gateway_url" {
  description = "The API's URL: the Function URL, or the load balancer's name (point your certificate's host at it)."
  value = (
    local.deploy_lambda_gw ? aws_lambda_function_url.gateway[0].function_url :
    local.deploy_ecs_gw ? "https://${aws_lb.gateway[0].dns_name}" : null
  )
}

output "secrets_to_fill" {
  description = "Put a value in each before the compute is deployed (README \"Deploying\"). Names only: no value is ever in this configuration or its state."
  value = [
    aws_secretsmanager_secret.gateway_tokens.name,
    aws_secretsmanager_secret.agent_api_key.name,
  ]
}

output "image_repository" {
  description = "Where to push the image (a role that runs as a container)."
  value       = local.any_container ? aws_ecr_repository.image[0].repository_url : null
}

output "table" {
  description = "The DynamoDB table."
  value       = aws_dynamodb_table.swarm.name
}

output "queues" {
  description = "The queues' URLs, and the dead-letter queues to watch (a message there is one nobody could take)."
  value = {
    turns       = aws_sqs_queue.turns.url
    control     = aws_sqs_queue.control.url
    turns_dlq   = aws_sqs_queue.turns_dlq.url
    control_dlq = aws_sqs_queue.control_dlq.url
  }
}

output "roles" {
  description = "The identities: the gateway's, the worker's, and the sweep's schedule."
  value = {
    gateway = aws_iam_role.gateway.arn
    worker  = aws_iam_role.worker.arn
    sweep   = aws_iam_role.scheduler.arn
  }
}
