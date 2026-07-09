# Geweb AI Search Devtools

Local automation for building the current `geweb-ai-search` plugin ZIP and syncing it directly into the remote WordPress plugin volumes for `rsp` and `kb`.

## Setup

1. Copy `.env.example` to `.env`.
2. Set `WP_PLUGIN_REPO` to the local plugin repo path if needed.
3. Fill in `WP_ADMIN_URL` and `WP_USERNAME`.
4. Install dependencies:

```bash
nvm use
npm install
node node_modules/playwright/cli.js install chromium
```

If `npx playwright install chromium` fails on this machine, use `npm run wp:install-browser` instead. It calls Playwright with `node` directly and avoids the broken executable shim on this mount.

If Playwright downloads the browser but hangs while unpacking it, use the manual curl/unzip fallback:

```bash
npm run wp:install-browser:manual
```

## Deploy

Primary deploy path:

```bash
npm run wp:deploy
```

That command:

1. reads the plugin source from `WP_PLUGIN_REPO` or `/mnt/d/03-src/AI/geweb-ai-search`
2. connects to `grmt@rechtspreker.nl`
3. syncs the plugin into:
   - container `scripts-wordpress-rsp-1` at `/var/www/html/wp-content/plugins/geweb-ai-search/`
   - container `scripts-wordpress-kb-1` at `/var/www/html/wp-content/plugins/geweb-ai-search/`

You can override the target host or paths with:

```bash
export WP_DEPLOY_HOST='grmt@rechtspreker.nl'
export WP_REMOTE_RSP_PLUGIN_DIR='/opt/docker/volumes/html/wp-content-rsp/plugins/geweb-ai-search/'
export WP_REMOTE_KB_PLUGIN_DIR='/opt/docker/volumes/html/wp-content-kb/plugins/geweb-ai-search/'
```

The old browser-based upload flow is still available for UI testing:

```bash
npm run wp:deploy:browser
```

## UI test flow

`npm run wp:test` reuses the same credentials, skips plugin upload, and exercises this browser flow:

- log in to the `WP_ADMIN_URL` site
- visit a non-admin page on that same site
- log out
- visit `https://www.avpvh.nl/` or `WP_SESSION_CROSS_SITE_URL` if you override it
- log back in to the original site
- preview the AI workspace in desktop mode and then in mobile mode with the pane sliding interactions
- verify on an iPad-sized touch layout that the toolbar magnifying-glass hides and unhides the classic search panel, including the inline search box
