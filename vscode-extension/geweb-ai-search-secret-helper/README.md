# Geweb AI Search Secret Helper

This VS Code extension stores the WordPress admin password in VS Code Secret Storage and runs the Playwright-based plugin deploy flow without putting the password in `.env` or on the command line.

## Commands

- `Geweb AI Search: Set WordPress Password`
- `Geweb AI Search: Clear WordPress Password`
- `Geweb AI Search: Deploy Plugin`

## Notes

- Open the `geweb-ai-search` repo as the current workspace before running `Deploy Plugin`.
- The deploy command runs `npm run wp:deploy` in the workspace root and injects `WP_PASSWORD` only for that terminal session.
- Non-secret config such as `WP_ADMIN_URL` and `WP_USERNAME` should still live in `.env`.

## Packaging

From the repo root:

```bash
npm run vscode:package-extension
```

That creates `vscode-extension/geweb-ai-search-secret-helper.vsix`, which you can install in VS Code with `Extensions: Install from VSIX...`.
