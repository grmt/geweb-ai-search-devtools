const fs = require('fs');
const path = require('path');
const vscode = require('vscode');

const SECRET_KEY = 'geweb-ai-search.wp-password';
const TERMINAL_NAME = 'Geweb AI Search Deploy';

function getWorkspaceRoot() {
  const folder = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];

  return folder ? folder.uri.fsPath : null;
}

function looksLikeDevtoolsRoot(dirPath) {
  const packageJsonPath = path.join(dirPath, 'package.json');

  if (!fs.existsSync(packageJsonPath)) {
    return false;
  }

  try {
    const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
    return Boolean(packageJson.scripts && packageJson.scripts['wp:deploy']);
  } catch (_error) {
    return false;
  }
}

function resolveDevtoolsRoot(workspaceRoot) {
  if (!workspaceRoot) {
    return null;
  }

  const candidates = [
    workspaceRoot,
    path.join(path.dirname(workspaceRoot), `${path.basename(workspaceRoot)}-devtools`),
    path.join(path.dirname(workspaceRoot), 'geweb-ai-search-devtools'),
  ];

  return candidates.find(looksLikeDevtoolsRoot) || null;
}

async function promptForPassword() {
  return vscode.window.showInputBox({
    title: 'Geweb AI Search',
    prompt: 'Enter the WordPress admin password used for plugin deployment.',
    password: true,
    ignoreFocusOut: true,
  });
}

async function setWordPressPassword(context) {
  const password = await promptForPassword();

  if (!password) {
    return;
  }

  await context.secrets.store(SECRET_KEY, password);
  vscode.window.showInformationMessage('Stored the WordPress password in VS Code Secret Storage.');
}

async function clearWordPressPassword(context) {
  await context.secrets.delete(SECRET_KEY);
  vscode.window.showInformationMessage('Cleared the stored WordPress password.');
}

async function deployPlugin(context) {
  const workspaceRoot = getWorkspaceRoot();
  const devtoolsRoot = resolveDevtoolsRoot(workspaceRoot);

  if (!workspaceRoot) {
    vscode.window.showErrorMessage('Open the plugin repository folder before running the deploy command.');
    return;
  }

  if (!devtoolsRoot) {
    vscode.window.showErrorMessage(
      'Could not find geweb-ai-search-devtools. Keep it as a sibling folder or open that folder directly in VS Code.'
    );
    return;
  }

  let password = await context.secrets.get(SECRET_KEY);

  if (!password) {
    const choice = await vscode.window.showWarningMessage(
      'No WordPress password is stored yet.',
      'Set Password'
    );

    if (choice !== 'Set Password') {
      return;
    }

    password = await promptForPassword();

    if (!password) {
      return;
    }

    await context.secrets.store(SECRET_KEY, password);
  }

  const existingTerminal = vscode.window.terminals.find(
    (terminal) => terminal.name === TERMINAL_NAME
  );

  if (existingTerminal) {
    existingTerminal.dispose();
  }

  const terminal = vscode.window.createTerminal({
    name: TERMINAL_NAME,
    cwd: devtoolsRoot,
    env: {
      WP_PASSWORD: password,
      WP_PLUGIN_REPO: workspaceRoot,
    },
  });

  terminal.show(true);
  terminal.sendText(`cd "${devtoolsRoot}"`, true);
  terminal.sendText('npm run wp:deploy', true);
}

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('gewebAiSearch.setWordPressPassword', () =>
      setWordPressPassword(context)
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('gewebAiSearch.clearWordPressPassword', () =>
      clearWordPressPassword(context)
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('gewebAiSearch.deployPlugin', () => deployPlugin(context))
  );
}

function deactivate() {}

module.exports = {
  activate,
  deactivate,
};
