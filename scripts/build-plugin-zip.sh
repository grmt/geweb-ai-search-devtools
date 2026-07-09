#!/usr/bin/env bash
set -euo pipefail

plugin_slug="geweb-ai-search"
repo_dir="${WP_PLUGIN_REPO:-/mnt/d/03-src/AI/geweb-ai-search}"
plugin_file="$repo_dir/geweb-ai-search.php"
started_at_ms="$(date +%s%3N)"

log_step() {
  printf '[zip] %s\n' "$1" >&2
}

rsync_extra_args=()
if [[ "${WP_DEPLOY_VERBOSE:-}" == "1" || "${WP_DEPLOY_VERBOSE:-}" == "true" ]]; then
  rsync_extra_args+=(--info=progress2)
  log_step "Verbose rsync progress enabled"
fi

if [[ ! -f "$plugin_file" ]]; then
  echo "Could not find plugin bootstrap file at $plugin_file" >&2
  exit 1
fi

log_step "Reading plugin version from $plugin_file"

version="$(
  sed -n 's/^Version: //p' "$plugin_file" | head -n 1
)"

if [[ -z "$version" ]]; then
  echo "Could not determine plugin version from $plugin_file" >&2
  exit 1
fi

zip_name="${plugin_slug}-${version}.zip"
output_dir="${PLUGIN_ZIP_OUTPUT_DIR:-/mnt/d/03-src/AI}"
output_path="$output_dir/$zip_name"
staging_dir="$(mktemp -d)"
trap 'rm -rf "$staging_dir"' EXIT

log_step "Preparing staging directory $staging_dir"
mkdir -p "$staging_dir/$plugin_slug"
mkdir -p "$output_dir"

printf '[rsync] Synchronizing plugin files into staging...\n' >&2
rsync -a   --delete   "${rsync_extra_args[@]}"   --exclude '.git'   --exclude '.github'   --exclude '.DS_Store'   --exclude '__MACOSX'   --exclude '.gitignore'   --exclude '.node-version'   --exclude '.nvmrc'   --exclude '*.log'   --exclude '*.zip'   --exclude 'package.json'   --exclude 'package-lock.json'   --exclude 'playwright.config.js'   --exclude 'node_modules'   --exclude '.vscode'   --exclude 'vscode-extension'   --exclude 'playwright-report'   --exclude 'test-results'   --exclude '.env'   --exclude '.env.example'   --exclude 'scripts'   --exclude 'tests'   "$repo_dir/" "$staging_dir/$plugin_slug/"
printf '[rsync] Synchronizing plugin files into staging finished\n' >&2

log_step "Creating zip archive $output_path"
(
  cd "$staging_dir"
  rm -f "$output_path"
  zip -qr "$output_path" "$plugin_slug"
)

log_step "Zip archive ready"

ended_at_ms="$(date +%s%3N)"
zip_duration="$(awk "BEGIN { printf \"%.1fs\", (${ended_at_ms} - ${started_at_ms}) / 1000 }")"

printf '__GEWEB_ZIP_META__\t%s\t%s\n' "$ended_at_ms" "$zip_duration"
printf '__GEWEB_ZIP_PATH__\t%s\n' "$output_path"
