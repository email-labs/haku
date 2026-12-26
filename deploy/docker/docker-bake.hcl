variable "CARGO_PROFILE" {
  default = "release"
}

variable "IMAGE_PREFIX" {
  default = "haku-ci"
}

variable "REGISTRY_PREFIX" {
  default = "ghcr.io/email-labs/haku"
}

variable "SOURCE_URL" {
  default = "https://github.com/email-labs/haku"
}

variable "GIT_SHA" {
  default = ""
}

group "ci" {
  targets = ["api", "compute", "edge", "worker", "relay", "dkim-verifier"]
}

# Every image a deployment runs.
group "runtime" {
  targets = ["api", "compute", "edge", "worker", "relay"]
}

group "publish" {
  targets = ["publish-edge", "publish-compute"]
}

target "api" {
  context    = "."
  dockerfile = "deploy/docker/api.Dockerfile"
  tags       = ["${IMAGE_PREFIX}-api"]
}

target "service-base" {
  context    = "."
  dockerfile = "deploy/docker/services.Dockerfile"
  args = {
    CARGO_PROFILE = "${CARGO_PROFILE}"
  }
}

target "compute" {
  inherits = ["service-base"]
  target   = "compute"
  tags     = ["${IMAGE_PREFIX}-compute"]
}

target "edge" {
  inherits = ["service-base"]
  target   = "edge"
  tags     = ["${IMAGE_PREFIX}-edge"]
}

target "worker" {
  inherits = ["service-base"]
  target   = "worker"
  tags     = ["${IMAGE_PREFIX}-worker"]
}

target "relay" {
  inherits = ["service-base"]
  target   = "relay"
  tags     = ["${IMAGE_PREFIX}-relay"]
}

target "dkim-verifier" {
  inherits = ["service-base"]
  target   = "dkim-verifier"
  tags     = ["${IMAGE_PREFIX}-dkim-verifier"]
}

target "publish-edge" {
  inherits = ["service-base"]
  target   = "edge"
  tags = [
    "${REGISTRY_PREFIX}-edge:main",
    "${REGISTRY_PREFIX}-edge:${GIT_SHA}",
  ]
  labels = {
    "org.opencontainers.image.source" = "${SOURCE_URL}"
  }
}

target "publish-compute" {
  inherits = ["service-base"]
  target   = "compute"
  tags = [
    "${REGISTRY_PREFIX}-compute:main",
    "${REGISTRY_PREFIX}-compute:${GIT_SHA}",
  ]
  labels = {
    "org.opencontainers.image.source" = "${SOURCE_URL}"
  }
}
