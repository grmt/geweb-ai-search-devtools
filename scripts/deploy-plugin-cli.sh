#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

cd "$repo_root"
echo "wp:deploy:cli is now a compatibility wrapper for the container deploy path." >&2
npm run wp:deploy
