#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
default_zip_output_dir="$(cd "$repo_root/.." && pwd)"

if [[ -z "${WP_PASSWORD:-}" ]]; then
  if [[ ! -t 0 ]]; then
    echo "WP_PASSWORD is required when stdin is not interactive." >&2
    exit 1
  fi

  read -r -s -p "WordPress password: " WP_PASSWORD
  echo

  if [[ -z "$WP_PASSWORD" ]]; then
    echo "WordPress password cannot be empty." >&2
    exit 1
  fi

  export WP_PASSWORD
fi

export PLUGIN_ZIP_OUTPUT_DIR="${PLUGIN_ZIP_OUTPUT_DIR:-$default_zip_output_dir}"

cd "$repo_root"
npm run wp:deploy
