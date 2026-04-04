const { spawn } = require('child_process');
const path = require('path');
const startupStartedAt = Date.now();

function timestamp() {
  // Keep a fixed 24-hour timestamp format in deploy logs so timings stay easy to compare across environments.
  // If you want the runtime locale instead, pass `undefined` as the locale argument here.
  return new Date().toLocaleTimeString('en-GB', { hour12: false });
}

function timestampFor(epochMs) {
  return new Date(epochMs).toLocaleTimeString('en-GB', { hour12: false });
}

function logStartup(step) {
  console.log(`\n[${timestamp()}] [deploy] ${step}`);
}

function isVerbose() {
  return process.env.WP_DEPLOY_VERBOSE === '1' || process.env.WP_DEPLOY_VERBOSE === 'true';
}

logStartup('Script starting...');

const dotenvLoadStartedAt = Date.now();
const dotenv = require('dotenv');
dotenv.config({ path: path.join(__dirname, '..', '.env') });
logStartup(`Loaded dotenv in ${((Date.now() - dotenvLoadStartedAt) / 1000).toFixed(1)}s`);

function requireEnv(name) {
  const value = process.env[name];

  if (!value) {
    if (name === 'WP_PASSWORD') {
      throw new Error(
        [
          'Missing WP_PASSWORD.',
          '',
          'Recommended: use the Geweb AI Search VS Code extension.',
          '',
          'From the geweb-ai-search-devtools repo:',
          '  npm run vscode:package-extension',
          '',
          'In VS Code:',
          '  1. Run: Extensions: Install from VSIX...',
          '  2. Install: vscode-extension/geweb-ai-search-secret-helper.vsix',
          '  3. Open the geweb-ai-search workspace',
          '  4. Open the Command Palette with Ctrl+Shift+P (or F1)',
          '  5. Run: Geweb AI Search: Set WordPress Password',
          '  6. Open the Command Palette again with Ctrl+Shift+P (or F1)',
          '  7. Run: Geweb AI Search: Deploy Plugin',
          '',
          'Note: the VS Code-stored password is only injected into the terminal started by',
          'Geweb AI Search: Deploy Plugin. It is not automatically available in new terminals',
          'you open yourself.',
          '',
          'Shell fallback for the current terminal session:',
          "  export WP_PASSWORD='your-password'",
          '  npm run wp:deploy',
        ].join('\n')
      );
    }

    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

function buildPluginZip() {
  const scriptPath = path.join(__dirname, 'build-plugin-zip.sh');
  const startedAt = Date.now();

  console.log(`\n[${timestamp()}] [deploy] Building plugin zip...`);

  return new Promise((resolve, reject) => {
    const child = spawn('bash', [scriptPath], {
      cwd: path.join(__dirname, '..'),
      stdio: ['ignore', 'pipe', 'inherit'],
    });

    let stdout = '';
    let settled = false;

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.on('error', (error) => {
      if (settled) {
        return;
      }
      settled = true;
      const endedAt = Date.now();
      console.log(`\n[${timestampFor(endedAt)}] [deploy] Building plugin zip failed after ${((endedAt - startedAt) / 1000).toFixed(1)}s`);
      reject(error);
    });

    child.on('close', (code) => {
      if (settled) {
        return;
      }
      settled = true;
      const observedEndedAt = Date.now();
      const stdoutLines = stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const metaLine = stdoutLines.find((line) => line.startsWith('__GEWEB_ZIP_META__\t')) || '';
      const pathLine = stdoutLines.find((line) => line.startsWith('__GEWEB_ZIP_PATH__\t')) || '';

      let endedAt = observedEndedAt;
      let zipDuration = `${((observedEndedAt - startedAt) / 1000).toFixed(1)}s`;
      let outputPath = '';

      if (metaLine) {
        const [, endedAtRaw = '', zipDurationRaw = ''] = metaLine.split('\t');
        const parsedEndedAt = Number.parseInt(endedAtRaw, 10);
        if (Number.isFinite(parsedEndedAt) && parsedEndedAt > 0) {
          endedAt = parsedEndedAt;
        }
        if (zipDurationRaw) {
          zipDuration = zipDurationRaw;
        }
      }

      if (pathLine) {
        outputPath = pathLine.replace(/^__GEWEB_ZIP_PATH__\t/, '');
      }

      if (code !== 0) {
        console.log(`\n[${timestampFor(endedAt)}] [deploy] Building plugin zip failed after ${zipDuration}`);
        reject(new Error(`Plugin zip build failed with exit code ${code}.`));
        return;
      }

      resolve({
        path: outputPath,
        startedAt,
        endedAt,
        zipDuration,
      });
    });
  });
}

async function logStep(step) {
  console.log(`\n[${timestamp()}] [deploy] ${step}`);
}

function formatDuration(startMs) {
  return `${((Date.now() - startMs) / 1000).toFixed(1)}s`;
}

async function timedStep(label, fn) {
  const startedAt = Date.now();
  await logStep(`${label}...`);
  try {
    const result = await fn();
    await logStep(`${label} completed in ${formatDuration(startedAt)}`);
    return result;
  } catch (error) {
    await logStep(`${label} failed after ${formatDuration(startedAt)}`);
    throw error;
  }
}

async function fillFirstVisible(page, selectors, value) {
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    if (await locator.isVisible().catch(() => false)) {
      await locator.fill(value);
      return true;
    }
  }

  return false;
}

async function clickFirstVisible(page, selectors) {
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    if (await locator.isVisible().catch(() => false)) {
      await locator.click();
      return true;
    }
  }

  return false;
}

async function expectVisible(locator, timeout, message) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeout) {
    if (await locator.isVisible().catch(() => false)) {
      return;
    }
    await locator.page().waitForTimeout(250);
  }

  throw new Error(message);
}

async function waitForCondition(fn, timeout, message) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeout) {
    if (await fn()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(message);
}

async function waitForNetworkIdleIfPossible(page, label, timeout = 5000) {
  try {
    await page.waitForLoadState('networkidle', { timeout });
  } catch (error) {
    await logStep(`${label} did not reach network idle within ${timeout}ms; continuing`);
  }
}

async function submitLoginForm(page, username, password) {
  const filledUsername = await fillFirstVisible(
    page,
    [
      'input[name="log"]',
      'input#user_login',
      'input[autocomplete="username"]',
      'input[type="text"]',
      'input[type="email"]',
    ],
    username
  );

  if (!filledUsername) {
    throw new Error('Could not find the WordPress username field.');
  }

  await logStep('Filled username');

  const filledPassword = await fillFirstVisible(
    page,
    [
      'input[name="pwd"]',
      'input#user_pass',
      'input[autocomplete="current-password"]',
      'input[type="password"]',
    ],
    password
  );

  if (!filledPassword) {
    throw new Error('Could not find the WordPress password field.');
  }

  await logStep('Filled password');

  const rememberMe = page.locator('input[name="rememberme"], input#rememberme').first();
  if (await rememberMe.isVisible().catch(() => false)) {
    try {
      await rememberMe.check();
      await logStep('Enabled Remember Me');
    } catch (_error) {}
  }

  const clickedLogin = await clickFirstVisible(page, [
    'button:has-text("Log in")',
    'button:has-text("Login")',
    'button:has-text("Inloggen")',
    'input[type="submit"][value="Log in"]',
    'input[type="submit"][value="Login"]',
    'input[type="submit"][value="Inloggen"]',
    '#wp-submit',
  ]);

  if (!clickedLogin) {
    throw new Error('Could not find the WordPress login button.');
  }

  await logStep('Submitted login');
}

async function loginShowsCookieError(page) {
  return page
    .locator('body')
    .filter({ hasText: /cookies.*browser|cookies geblokkeerd|cookies inschakelen/i })
    .first()
    .isVisible()
    .catch(() => false);
}

async function hasLoggedInCookie(page) {
  const cookies = await page.context().cookies();
  return cookies.some((cookie) => cookie.name.startsWith('wordpress_logged_in_'));
}

async function waitForLoggedInSession(page) {
  await expectVisible(
    page.locator('#wpadminbar, body.wp-admin, #adminmenuwrap').first(),
    30000,
    'Expected the WordPress admin UI to become visible after login.'
  );

  await waitForCondition(
    async () => hasLoggedInCookie(page),
    15000,
    'Expected a WordPress logged-in cookie after login.'
  );
}

async function ensureUploadPage(page, uploadUrl) {
  const fileInput = page.locator('input[type="file"]').first();

  if (await fileInput.isVisible().catch(() => false)) {
    return fileInput;
  }

  await logStep('Upload form not visible yet; reopening plugin upload page');
  await page.goto(uploadUrl, { waitUntil: 'domcontentloaded' });
  await waitForNetworkIdleIfPossible(page, 'Upload page');

  if (page.url().includes('wp-login.php')) {
    throw new Error(`WordPress redirected back to login while opening the upload page: ${page.url()}`);
  }

  await expectVisible(fileInput, 30000, 'Expected the plugin upload file input to become visible.');
  return fileInput;
}

async function loginIfNeeded(page, homeUrl, username, password) {
  if (!page.url().includes('wp-login.php')) {
    return;
  }

  await logStep('Detected WordPress login page');

  await submitLoginForm(page, username, password);
  await page.waitForLoadState('domcontentloaded');

  if (await loginShowsCookieError(page)) {
    await logStep('WordPress reported a cookie/browser login error; retrying login once');
    await page.goto(homeUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('domcontentloaded');
    if (!page.url().includes('wp-login.php')) {
      return;
    }
    await submitLoginForm(page, username, password);
    await page.waitForLoadState('domcontentloaded');
  }

  if (await loginShowsCookieError(page)) {
    throw new Error('WordPress still reports a cookie/browser login error after retrying once.');
  }

  await page.waitForURL((url) => !url.toString().includes('wp-login.php'), { timeout: 30000 });
  await waitForNetworkIdleIfPossible(page, 'WordPress admin after login');
  await waitForLoggedInSession(page);
  await logStep(`Logged in successfully; current URL: ${page.url()}`);
  await logWordPressCookies(page, 'Post-login');
}

async function logWordPressCookies(page, label) {
  const cookies = await page.context().cookies();
  const relevantCookies = cookies.filter((cookie) => /wordpress|wp-settings|comment_author/i.test(cookie.name));
  const summary = relevantCookies.length
    ? relevantCookies
        .map((cookie) => `${cookie.name}@${cookie.domain}${cookie.path}`)
        .join(', ')
    : 'none';
  await logStep(`${label} cookies: ${summary}`);
}

async function maybeHoldBrowserOpen(page, error) {
  const shouldHold = process.env.PW_KEEP_BROWSER_OPEN_ON_FAILURE !== 'false' && !page.isClosed();

  if (!shouldHold) {
    return;
  }

  console.error(`\n[deploy] Failure: ${error.message}`);
  console.error(`[deploy] Final URL: ${page.url()}`);
  console.error('[deploy] Browser will stay open for 5 minutes for inspection. Press Ctrl+C in the terminal when you are done.');
  await page.waitForTimeout(300000);
}

async function readJsonResponse(response) {
  const rawText = await response.text();
  try {
    return rawText ? JSON.parse(rawText) : null;
  } catch (error) {
    throw new Error(`Expected JSON response but got: ${rawText.slice(0, 300)}`);
  }
}

async function postAdminAjax(page, data) {
  const adminAjaxUrl = await page.evaluate(() => globalThis.gewebAisearchAdmin?.ajaxUrl || globalThis.ajaxurl || '');
  if (!adminAjaxUrl) {
    throw new Error('Could not resolve the WordPress admin-ajax URL from the admin page.');
  }

  const response = await page.context().request.post(adminAjaxUrl, {
    form: data,
  });

  return {
    status: response.status(),
    body: await readJsonResponse(response),
  };
}

async function getAdminLockingState(page) {
  return page.evaluate(() => ({
    nonce: String(globalThis.gewebAisearchAdmin?.adminActionNonce || '').trim(),
    groupRevision: String(document.getElementById('geweb_ai_search_group_revision')?.value || '').trim(),
  }));
}

async function runPostDeployVerification(context, adminUrl) {
  const verificationStartedAt = Date.now();
  await logStep('Running post-deploy verification...');

  const promptsUrl = new URL('admin.php?page=geweb-ai-search&geweb_tab=prompts', adminUrl).toString();
  const page = await context.newPage();

  try {
    await page.goto(promptsUrl, { waitUntil: 'domcontentloaded' });
    await waitForNetworkIdleIfPossible(page, 'AI Search prompts admin page');

    const initialState = await getAdminLockingState(page);
    if (!initialState.nonce) {
      throw new Error('Post-deploy verification could not find the admin action nonce.');
    }
    if (!initialState.groupRevision) {
      throw new Error('Post-deploy verification could not find the group revision hidden field.');
    }

    await logStep(`Post-deploy verification loaded revision ${initialState.groupRevision}`);

    const refreshResult = await postAdminAjax(page, {
      action: 'geweb_refresh_referenced_documents',
      nonce: initialState.nonce,
    });
    if (refreshResult.status !== 200 || !refreshResult.body?.success || !refreshResult.body?.data?.group_revision) {
      throw new Error(`Referenced documents refresh verification failed with status ${refreshResult.status}.`);
    }

    const refreshedRevision = String(refreshResult.body.data.group_revision || '').trim();
    await logStep(`Referenced documents refresh returned revision ${refreshedRevision}`);

    const firstMutation = await postAdminAjax(page, {
      action: 'geweb_clear_prompt_history',
      nonce: initialState.nonce,
      group_revision: initialState.groupRevision,
    });
    if (firstMutation.status !== 200 || !firstMutation.body?.success || !firstMutation.body?.data?.group_revision) {
      throw new Error(`First optimistic-lock mutation failed with status ${firstMutation.status}.`);
    }

    const updatedRevision = String(firstMutation.body.data.group_revision || '').trim();
    await logStep(`First optimistic-lock mutation succeeded; revision advanced to ${updatedRevision}`);

    const staleMutation = await postAdminAjax(page, {
      action: 'geweb_clear_prompt_history',
      nonce: initialState.nonce,
      group_revision: initialState.groupRevision,
    });
    if (staleMutation.status !== 409 || staleMutation.body?.success !== false || !staleMutation.body?.data?.current_revision) {
      throw new Error(`Expected a 409 stale-revision conflict, got status ${staleMutation.status}.`);
    }

    const recoveredRevision = String(staleMutation.body.data.current_revision || '').trim();
    await logStep(`Stale optimistic-lock mutation correctly returned 409; current revision is ${recoveredRevision}`);

    const recoveryMutation = await postAdminAjax(page, {
      action: 'geweb_clear_prompt_history',
      nonce: initialState.nonce,
      group_revision: recoveredRevision,
    });
    if (recoveryMutation.status !== 200 || !recoveryMutation.body?.success || !recoveryMutation.body?.data?.group_revision) {
      throw new Error(`Recovery mutation after conflict failed with status ${recoveryMutation.status}.`);
    }

    await logStep(`Post-deploy verification passed in ${formatDuration(verificationStartedAt)}`);
  } finally {
    await page.close().catch(() => {});
  }
}

async function run() {
  const deployStartedAt = Date.now();
  let chromium;
  const adminUrl = requireEnv('WP_ADMIN_URL');
  const username = requireEnv('WP_USERNAME');
  const password = requireEnv('WP_PASSWORD');
  let zipPath = process.env.WP_PLUGIN_ZIP;
  let zipBuildTask = null;
  let zipBuildLoggedTask = null;

  await logStep(`Environment checks completed in ${formatDuration(startupStartedAt)}`);

  if (zipPath) {
    await logStep(`Using prebuilt plugin zip ${zipPath}`);
  } else {
    zipBuildTask = buildPluginZip();
  }

  const playwrightLoadStartedAt = Date.now();
  await logStep('Loading Playwright...');
  ({ chromium } = require('playwright'));
  await logStep(`Loaded Playwright in ${formatDuration(playwrightLoadStartedAt)}`);

  if (zipBuildTask) {
    zipBuildLoggedTask = zipBuildTask.then(async (zipBuildResult) => {
      await logStep(`Building plugin zip completed in ${zipBuildResult.zipDuration}, finished at ${timestampFor(zipBuildResult.endedAt)}`);
      return zipBuildResult;
    });
  }

  const browser = await timedStep('Launching Chromium', async () =>
    chromium.launch({
      headless: process.env.PW_HEADLESS !== 'false',
      slowMo: Number(process.env.PW_SLOW_MO || 0),
    })
  );
  const context = await timedStep('Creating browser context', async () => browser.newContext());
  const page = await timedStep('Opening browser page', async () => context.newPage());

  try {
    const adminBaseUrl = new URL(adminUrl);
    const uploadUrl = new URL('plugin-install.php?tab=upload', adminBaseUrl).toString();
    const homeUrl = new URL('/', adminBaseUrl).toString();

    await timedStep(`Opening ${homeUrl}`, async () => {
      await page.goto(homeUrl, { waitUntil: 'domcontentloaded' });
    });

    if (!page.url().includes('wp-login.php')) {
      await timedStep(`Opening ${adminUrl}`, async () => {
        await page.goto(adminUrl, { waitUntil: 'domcontentloaded' });
      });
    }

    await timedStep('Logging into WordPress if needed', async () => {
      await loginIfNeeded(page, homeUrl, username, password);
      await waitForLoggedInSession(page);
    });

    await timedStep(`Navigating to ${uploadUrl}`, async () => {
      await page.goto(uploadUrl, { waitUntil: 'domcontentloaded' });
      await waitForNetworkIdleIfPossible(page, 'Plugin upload page');
    });

    const fileInput = await ensureUploadPage(page, uploadUrl);

    if (zipBuildTask) {
      const zipBuildResult = await zipBuildLoggedTask;
      zipPath = zipBuildResult.path;
      await logStep(`Built plugin zip ${zipPath}`);
    }

    await timedStep(`Uploading ${zipPath}`, async () => {
      await fileInput.setInputFiles(zipPath);

      const clickedInstall = await clickFirstVisible(page, [
        'button:has-text("Install Now")',
        'button:has-text("Nu installeren")',
        'button:has-text("Installeren")',
        'input[type="submit"][value="Install Now"]',
        'input[type="submit"][value="Nu installeren"]',
        'input[type="submit"][value="Installeren"]',
        '#install-plugin-submit',
      ]);

      if (!clickedInstall) {
        throw new Error('Could not find the plugin install button on the upload page.');
      }

      await logStep('Submitted plugin upload');
      await waitForNetworkIdleIfPossible(page, 'Plugin upload submit');
    });

    const replaceLink = page.locator('a').filter({ hasText: /replace current with uploaded|huidige vervangen door geuploade|vervang.*geuploade|replace/i }).first();
    const replaceButton = page.locator('button, input[type="submit"]').filter({ hasText: /replace current with uploaded|huidige vervangen door geuploade|vervang.*geuploade|replace/i }).first();

    if (await replaceLink.isVisible().catch(() => false)) {
      await timedStep('Replacing existing plugin with uploaded zip', async () => {
        await replaceLink.click();
        await waitForNetworkIdleIfPossible(page, 'Replace existing plugin');
      });
    } else if (await replaceButton.isVisible().catch(() => false)) {
      await timedStep('Replacing existing plugin with uploaded zip', async () => {
        await replaceButton.click();
        await waitForNetworkIdleIfPossible(page, 'Replace existing plugin');
      });
    }

    const activateLink = page.locator('a').filter({ hasText: /activate plugin|plugin activeren|activeren/i }).first();
    if (await activateLink.isVisible().catch(() => false)) {
      await timedStep('Activating plugin', async () => {
        await activateLink.click();
        await waitForNetworkIdleIfPossible(page, 'Activate plugin');
      });
    }

    await timedStep('Verifying plugin is active', async () => {
      await page.goto(new URL('plugins.php', adminUrl).toString(), {
        waitUntil: 'domcontentloaded',
      });

      const pluginRow = page.locator('tr').filter({ hasText: 'Geweb AI Search' }).first();
      await expectVisible(pluginRow, 15000, 'Expected the Geweb AI Search plugin row to be visible.');

      const deactivateLink = pluginRow.locator('a').filter({ hasText: /deactivate|deactiveren/i }).first();
      await expectVisible(deactivateLink, 15000, 'Expected the Geweb AI Search plugin to be active.');
    });

    await timedStep('Post-deploy verification', async () => {
      await runPostDeployVerification(context, adminUrl);
    });

    await logStep(`Deploy finished in ${formatDuration(deployStartedAt)}`);
    await browser.close();
    process.exit(0);
  } catch (error) {
    await logStep(`Deploy failed after ${formatDuration(deployStartedAt)}`);
    await maybeHoldBrowserOpen(page, error);
    await browser.close();
    throw error;
  }
}

run().catch((error) => {
  if (isVerbose() && error && error.stack) {
    console.error(error.stack);
  } else {
    const message = error && error.message ? error.message : String(error);
    console.error(`Error: ${message}`);
  }
  process.exit(1);
});
