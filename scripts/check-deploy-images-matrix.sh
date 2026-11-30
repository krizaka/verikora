#!/usr/bin/env bash
# Fails when a deploy/*/Dockerfile is built by neither .github/workflows/deploy-images.yml (matrix) nor ci.yml (container-dockerfile)
# (krizaka-internal#5359).
set -euo pipefail
cd "$(dirname "$0")/.."
missing=0
for file in deploy/*/Dockerfile; do
  name="$(basename "$(dirname "$file")")"
  if grep -Eq "image: \[.*\b${name}\b.*\]" .github/workflows/deploy-images.yml; then continue; fi
  if grep -Fq "container-dockerfile: ${file}" .github/workflows/ci.yml; then continue; fi
  echo "deploy-images: ${file} is built by no workflow (add it to the matrix of deploy-images.yml)" >&2
  missing=1
done
exit "$missing"
