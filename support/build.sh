#!/bin/bash
# Builds the Picsur docker image from this repository's source.
# Usage: ./support/build.sh [image-name]   (default: picsur:local)
#
# To publish to your own registry, e.g.:
#   ./support/build.sh ghcr.io/<you>/picsur:latest && docker push ghcr.io/<you>/picsur:latest

set -euo pipefail

IMAGE="${1:-picsur:local}"

# Go to the repository root
cd "$(dirname "${BASH_SOURCE[0]}")/.."

VERSION=$(node -p "require('./package.json').version")
echo "Building Picsur $VERSION as $IMAGE"

docker build \
  --pull \
  -t "$IMAGE" \
  -f ./support/picsur.Dockerfile .

echo "Done building $IMAGE"
