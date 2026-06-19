# Geweb AI Search Devtools

Local automation for building the current `geweb-ai-search` plugin ZIP and uploading it to a remote WordPress admin with Playwright.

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

Use either:
- the included VS Code extension to store the WordPress password in Secret Storage and run the deploy command, or
- `WP_PASSWORD` in your shell session.

### Set the password

If you want to keep the WordPress password out of `.env` and out of your shell history, use the included VS Code extension:

1. From the devtools repo root, package the extension:

```bash
npm run vscode:package-extension
```

2. In VS Code, run `Extensions: Install from VSIX...`.
3. Install `vscode-extension/geweb-ai-search-secret-helper.vsix`.
4. Open the `geweb-ai-search` repo in VS Code.
5. Run `Geweb AI Search: Set WordPress Password` from the Command Palette.

The extension stores the password in VS Code Secret Storage and injects `WP_PASSWORD` only for the deploy terminal session.

If you prefer not to use the extension, you can set the password manually in your shell:

```bash
export WP_PASSWORD='your-password'
```

Then run:

```bash
npm run wp:deploy
```

Or use the command-line wrapper, which prompts for the password without echoing it and
keeps it scoped to the deploy process:

```bash
npm run wp:deploy:cli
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
