# AgentDeck team server on AWS: ECS Fargate (ARM) + RDS Postgres, behind CloudFront for HTTPS.
# The load balancer only accepts CloudFront traffic carrying a secret header. Secrets live in Secrets Manager.
# Runs in the account's default VPC. Use ./deploy.sh rather than terraform directly: it pushes the image first.

terraform {
  required_version = ">= 1.6"
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 6.0" }
    random = { source = "hashicorp/random", version = "~> 3.6" }
  }
}

variable "region" {
  type    = string
  default = "eu-central-1"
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
variable "db_instance_class" {
  type    = string
  default = "db.t4g.micro"
}
variable "deletion_protection" {
  type    = bool
  default = true
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { app = "agentdeck" }
  }
}

locals {
  deploy = var.image != ""
}

data "aws_vpc" "default" {
  default = true
}
data "aws_subnets" "default" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
  filter {
    name   = "default-for-az"
    values = ["true"]
  }
}
data "aws_ec2_managed_prefix_list" "cloudfront" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}
data "aws_cloudfront_cache_policy" "disabled" {
  name = "Managed-CachingDisabled"
}
data "aws_cloudfront_origin_request_policy" "all_but_host" {
  name = "Managed-AllViewerExceptHostHeader"
}

# AWS-managed encryption; a key of your own is billed monthly.
#trivy:ignore:AVD-AWS-0033
resource "aws_ecr_repository" "server" {
  name                 = "agentdeck-server"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = true
  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "random_password" "db" {
  length  = 32
  special = false
}
resource "random_password" "team_token" {
  length  = 40
  special = false
}
resource "random_password" "origin_secret" {
  length  = 32
  special = false
}

# Network -------------------------------------------------------------------

resource "aws_security_group" "alb" {
  name        = "agentdeck-alb"
  description = "AgentDeck load balancer: CloudFront only"
  vpc_id      = data.aws_vpc.default.id
  ingress {
    description     = "HTTP from CloudFront"
    from_port       = 80
    to_port         = 80
    protocol        = "tcp"
    prefix_list_ids = [data.aws_ec2_managed_prefix_list.cloudfront.id]
  }
  egress {
    description = "To the server, inside the VPC"
    from_port   = 8787
    to_port     = 8787
    protocol    = "tcp"
    cidr_blocks = [data.aws_vpc.default.cidr_block]
  }
}

resource "aws_security_group" "task" {
  name        = "agentdeck-task"
  description = "AgentDeck server: from the load balancer only"
  vpc_id      = data.aws_vpc.default.id
  ingress {
    description     = "From the load balancer"
    from_port       = 8787
    to_port         = 8787
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }
  # Open: the image, secrets and logs are on public AWS endpoints, and a webhook may be at any address and port.
  egress {
    description = "Outbound"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    #trivy:ignore:AVD-AWS-0104
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "db" {
  name        = "agentdeck-db"
  description = "AgentDeck database: from the server only"
  vpc_id      = data.aws_vpc.default.id
  ingress {
    description     = "Postgres from the server"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.task.id]
  }
}

# Database ------------------------------------------------------------------

resource "aws_db_subnet_group" "db" {
  name       = "agentdeck"
  subnet_ids = data.aws_subnets.default.ids
}

# No Performance Insights on the smallest instance, and the server signs in with a generated password, not IAM.
#trivy:ignore:AVD-AWS-0133
#trivy:ignore:AVD-AWS-0176
resource "aws_db_instance" "db" {
  identifier                = "agentdeck"
  engine                    = "postgres"
  engine_version            = "17"
  instance_class            = var.db_instance_class
  allocated_storage         = 20
  storage_type              = "gp3"
  storage_encrypted         = true
  db_name                   = "agentdeck"
  username                  = "agentdeck"
  password                  = random_password.db.result
  db_subnet_group_name      = aws_db_subnet_group.db.name
  vpc_security_group_ids    = [aws_security_group.db.id]
  publicly_accessible       = false
  backup_retention_period   = 7
  deletion_protection       = var.deletion_protection
  skip_final_snapshot       = !var.deletion_protection
  final_snapshot_identifier = var.deletion_protection ? "agentdeck-final" : null
}

# Secrets -------------------------------------------------------------------

# AWS-managed key; a key of your own is billed monthly.
#trivy:ignore:AVD-AWS-0098
resource "aws_secretsmanager_secret" "team_token" {
  name                    = "agentdeck/team-token"
  recovery_window_in_days = 0
}
resource "aws_secretsmanager_secret_version" "team_token" {
  secret_id     = aws_secretsmanager_secret.team_token.id
  secret_string = random_password.team_token.result
}

# AWS-managed key; a key of your own is billed monthly.
#trivy:ignore:AVD-AWS-0098
resource "aws_secretsmanager_secret" "database_url" {
  name                    = "agentdeck/database-url"
  recovery_window_in_days = 0
}
resource "aws_secretsmanager_secret_version" "database_url" {
  secret_id     = aws_secretsmanager_secret.database_url.id
  secret_string = "postgres://agentdeck:${random_password.db.result}@${aws_db_instance.db.address}:5432/agentdeck"
}

# Service -------------------------------------------------------------------

# AWS-managed encryption; a key of your own is billed monthly.
#trivy:ignore:AVD-AWS-0017
resource "aws_cloudwatch_log_group" "server" {
  name              = "/agentdeck/server"
  retention_in_days = 30
}

resource "aws_iam_role" "execution" {
  name = "agentdeck-execution"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}
resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}
resource "aws_iam_role_policy" "read_secrets" {
  name = "read-agentdeck-secrets"
  role = aws_iam_role.execution.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "secretsmanager:GetSecretValue"
      Resource = [aws_secretsmanager_secret.team_token.arn, aws_secretsmanager_secret.database_url.arn]
    }]
  })
}

# Container Insights is billed per metric.
#trivy:ignore:AVD-AWS-0034
resource "aws_ecs_cluster" "agentdeck" {
  name = "agentdeck"
}

resource "aws_ecs_task_definition" "server" {
  count                    = local.deploy ? 1 : 0
  family                   = "agentdeck-server"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.execution.arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64"
  }
  container_definitions = jsonencode([{
    name         = "server"
    image        = var.image
    essential    = true
    portMappings = [{ containerPort = 8787, protocol = "tcp" }]
    environment = [{ name = "PORT", value = "8787" }, { name = "DATABASE_SSL", value = "require" }, { name = "TEAM_NAME", value = var.team_name },
      { name = "AGENTDECK_KIND", value = "aws" },
      # Behind CloudFront the Host header is the load balancer, so invites made over MCP use this URL.
    { name = "PUBLIC_URL", value = "https://${aws_cloudfront_distribution.server.domain_name}" }]
    secrets = [
      { name = "TEAM_TOKEN", valueFrom = aws_secretsmanager_secret.team_token.arn },
      { name = "DATABASE_URL", valueFrom = aws_secretsmanager_secret.database_url.arn },
    ]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.server.name
        awslogs-region        = var.region
        awslogs-stream-prefix = "server"
      }
    }
  }])
}

# Public on purpose: CloudFront reaches it, and its security group admits only CloudFront.
#trivy:ignore:AVD-AWS-0053
resource "aws_lb" "server" {
  name                       = "agentdeck"
  load_balancer_type         = "application"
  drop_invalid_header_fields = true
  security_groups            = [aws_security_group.alb.id]
  subnets                    = data.aws_subnets.default.ids
}

resource "aws_lb_target_group" "server" {
  name        = "agentdeck"
  port        = 8787
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = data.aws_vpc.default.id
  health_check {
    path    = "/health"
    matcher = "200"
  }
}

# Only requests that came through CloudFront (secret header) reach the server.
# HTTP between CloudFront and here: HTTPS needs a domain and certificate of your own, which this deploy does not ask for. People reach CloudFront over HTTPS only.
#trivy:ignore:AVD-AWS-0054
resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.server.arn
  port              = 80
  protocol          = "HTTP"
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "application/json"
      message_body = "{\"error\":\"forbidden\"}"
      status_code  = "403"
    }
  }
}
resource "aws_lb_listener_rule" "from_cloudfront" {
  listener_arn = aws_lb_listener.http.arn
  priority     = 1
  condition {
    http_header {
      http_header_name = "x-agentdeck-origin"
      values           = [random_password.origin_secret.result]
    }
  }
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.server.arn
  }
}

resource "aws_ecs_service" "server" {
  count           = local.deploy ? 1 : 0
  name            = "agentdeck-server"
  cluster         = aws_ecs_cluster.agentdeck.id
  task_definition = aws_ecs_task_definition.server[0].arn
  desired_count   = 1
  launch_type     = "FARGATE"
  network_configuration {
    subnets          = data.aws_subnets.default.ids
    security_groups  = [aws_security_group.task.id]
    assign_public_ip = true # to pull the image without a NAT gateway; inbound is still load balancer only
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.server.arn
    container_name   = "server"
    container_port   = 8787
  }
  depends_on = [aws_lb_listener_rule.from_cloudfront]
}

# No WAF: it is billed monthly. Every request but /health and the empty board page needs a token.
#trivy:ignore:AVD-AWS-0011
resource "aws_cloudfront_distribution" "server" {
  enabled         = true
  comment         = "AgentDeck team server"
  price_class     = "PriceClass_100"
  is_ipv6_enabled = true
  origin {
    domain_name = aws_lb.server.dns_name
    origin_id   = "alb"
    custom_header {
      name  = "x-agentdeck-origin"
      value = random_password.origin_secret.result
    }
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "http-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }
  default_cache_behavior {
    target_origin_id         = "alb"
    viewer_protocol_policy   = "https-only"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_but_host.id
  }
  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

output "registry" {
  value = aws_ecr_repository.server.repository_url
}
output "url" {
  value = "https://${aws_cloudfront_distribution.server.domain_name}"
}
output "team_token" {
  value     = random_password.team_token.result
  sensitive = true
}
