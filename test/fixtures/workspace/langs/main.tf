terraform {
  required_version = ">= 1.6.0"
}

provider "aws" {
  region = var.region
}

variable "region" {
  default = "us-east-1"
}

data "aws_ami" "ubuntu" {
  most_recent = true
}

resource "aws_instance" "web" {
  ami = data.aws_ami.ubuntu.id
  user_data = <<-EOF
    resource "fake" "ignored" {}
  EOF
}

module "vpc" {
  source = "./modules/vpc"
}

locals {
  env = "prod"
}

output "instance_id" {
  value = aws_instance.web.id
}
