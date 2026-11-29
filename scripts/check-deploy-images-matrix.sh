#!/usr/bin/env bash
# Fails when a deploy/*/Dockerfile is not built by .github/workflows/deploy-images.yml (krizaka-internal#5359).
set -euo pipefail
cd "$(dirname "$0")/.."
missing=0
for file in deploy/*/Dockerfile; do
  name="$(basename "$(dirname "$file")")"
  if ! grep -Eq "image: \[.*\b${name}\b.*\]" .github/workflows/deploy-images.yml; then
    echo "deploy-images: ${file} is not in the matrix of .github/workflows/deploy-images.yml" >&2
    missing=1
  fi
done
exit "$missing"
