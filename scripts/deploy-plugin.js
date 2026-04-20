const { spawn } = require('child_process');
const path = require('path');
const startupStartedAt = Date.now();
const cliArgs = new Set(process.argv.slice(2));
let activeTimedStepDepth = 0;

function timestamp() {
  // Keep a fixed 24-hour timestamp format in deploy logs so timings stay easy to compare across environments.
  // If you want the runtime locale instead, pass `undefined` as the locale argument here.
  return new Date().toLocaleTimeString('en-GB', { hour12: false });
}

function timestampFor(epochMs) {
  return new Date(epochMs).toLocaleTimeString('en-GB', { hour12: false });
}

function formatDeployLog(step, indentLevel = 0, atMs = Date.now()) {
  const indent = indentLevel > 0 ? '  '.repeat(indentLevel) : '';
  return `[${timestampFor(atMs)}] [deploy] ${indent}${step}`;
}

function logStartup(step) {
  console.log(formatDeployLog(step, 0));
}

function isVerbose() {
  return process.env.WP_DEPLOY_VERBOSE === '1' || process.env.WP_DEPLOY_VERBOSE === 'true';
}

function isUiTestMode() {
  return cliArgs.has('--ui-test') || process.env.WP_DEPLOY_MODE === 'ui-test';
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

  console.log(formatDeployLog('Building plugin zip...', 0));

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
      console.log(formatDeployLog(`Building plugin zip failed after ${((endedAt - startedAt) / 1000).toFixed(1)}s`, 0, endedAt));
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
        console.log(formatDeployLog(`Building plugin zip failed after ${zipDuration}`, 0, endedAt));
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
  console.log(formatDeployLog(step, activeTimedStepDepth));
}

function formatDuration(startMs) {
  return `${((Date.now() - startMs) / 1000).toFixed(1)}s`;
}

async function timedStep(label, fn) {
  const startedAt = Date.now();
  await logStep(`${label}...`);
  try {
    activeTimedStepDepth += 1;
    const result = await fn();
    activeTimedStepDepth = Math.max(0, activeTimedStepDepth - 1);
    await logStep(`${label} completed in ${formatDuration(startedAt)}`);
    return result;
  } catch (error) {
    activeTimedStepDepth = Math.max(0, activeTimedStepDepth - 1);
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

async function expectHidden(locator, timeout, message) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeout) {
    if (!await locator.isVisible().catch(() => false)) {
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

async function waitForLoggedOutSession(page) {
  await waitForCondition(
    async () => !(await hasLoggedInCookie(page)),
    15000,
    'Expected the WordPress logged-in cookie to disappear after logout.'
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
  } finally {
    await page.close().catch(() => {});
  }
}

async function getFrontendAiPageUrl(page) {
  return page.evaluate(() => {
    const localizedUrl = String(globalThis.gewebAisearchAdmin?.frontendAiPageUrl || '').trim();
    if (localizedUrl) {
      return localizedUrl;
    }

    const currentPageLink = document.querySelector('a[href*="/ai-search/"], a[href*="geweb_ai_conversation="]');
    return currentPageLink ? String(currentPageLink.href || '').trim() : '';
  });
}

async function previewWorkspacePaneToggle(page, selectors, label, pauseMs) {
  const button = page.locator(selectors.join(', ')).first();
  await expectVisible(button, 15000, `Expected the ${label} button to become visible in the AI workspace.`);
  await logStep(label);
  await button.click();
  await page.waitForTimeout(pauseMs);
}

async function openFrontendSitePage(page, url, label) {
  await logStep(`Opening ${label}: ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await waitForNetworkIdleIfPossible(page, label);
}

async function logoutFromWordPress(page, adminUrl) {
  const logoutUrl = new URL('wp-login.php?action=logout', adminUrl).toString();

  await openFrontendSitePage(page, logoutUrl, 'WordPress logout page');

  const clickedLogout = await clickFirstVisible(page, [
    'a:has-text("log out")',
    'a:has-text("Log Out")',
    'a:has-text("uitloggen")',
    'button:has-text("log out")',
    'button:has-text("Log Out")',
    'button:has-text("uitloggen")',
  ]);

  if (clickedLogout) {
    await logStep('Confirmed WordPress logout');
    await page.waitForLoadState('domcontentloaded');
    await waitForNetworkIdleIfPossible(page, 'WordPress post-logout page');
  } else {
    await logStep('WordPress logout confirmation was not shown; continuing with the current page state');
  }

  await waitForLoggedOutSession(page);
  await logWordPressCookies(page, 'Post-logout');
}

async function runCrossSiteSessionRegression(page, adminUrl, username, password) {
  const rspPublicUrl = new URL('/', adminUrl).toString();
  const crossSiteUrl = String(process.env.WP_SESSION_CROSS_SITE_URL || 'https://www.avpvh.nl/').trim();

  await openFrontendSitePage(page, rspPublicUrl, 'RSP non-admin page');

  if (page.url().includes('/wp-admin/') || page.url().includes('wp-login.php')) {
    throw new Error(`Expected a non-admin RSP page before logout, but landed on ${page.url()}`);
  }

  await logoutFromWordPress(page, adminUrl);
  await openFrontendSitePage(page, crossSiteUrl, 'cross-site page');

  await logStep(`Returning to RSP admin after cross-site visit: ${adminUrl}`);
  await page.goto(adminUrl, { waitUntil: 'domcontentloaded' });
  await waitForNetworkIdleIfPossible(page, 'RSP admin after cross-site visit');
  await loginIfNeeded(page, rspPublicUrl, username, password);
  await waitForLoggedInSession(page);
  await logWordPressCookies(page, 'Post-cross-site re-login');
}

function getPixel9aLikeViewport(isLandscape = false) {
  const portrait = {
    width: 412,
    height: 925,
  };

  if (!isLandscape) {
    return portrait;
  }

  return {
    width: portrait.height,
    height: portrait.width,
  };
}

function getPixel9aLikeDevice(baseDevice = {}, isLandscape = false) {
  const viewport = getPixel9aLikeViewport(isLandscape);
  return {
    ...baseDevice,
    viewport,
    screen: {
      width: isLandscape ? 2424 : 1080,
      height: isLandscape ? 1080 : 2424,
    },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 1080 / 412,
  };
}

async function openWorkspacePreviewPage(page, adminUrl) {
  const adminPageUrl = new URL('admin.php?page=geweb-ai-search', adminUrl).toString();

  await page.goto(adminPageUrl, { waitUntil: 'domcontentloaded' });
  await waitForNetworkIdleIfPossible(page, 'AI Search admin page');

  const frontendAiPageUrl = await getFrontendAiPageUrl(page);
  if (!frontendAiPageUrl) {
    throw new Error('Could not find the dedicated AI Search page URL for the workspace preview.');
  }

  await page.goto(frontendAiPageUrl, { waitUntil: 'domcontentloaded' });
  await waitForNetworkIdleIfPossible(page, 'AI workspace page');
  await page.bringToFront().catch(() => {});

  const workspace = page.locator('.geweb-ai-workspace').first();
  await expectVisible(workspace, 20000, 'Expected the dedicated AI workspace to become visible for the pane preview.');
  await logStep(`AI workspace preview loaded: ${page.url()}`);
}

async function runWorkspacePanePreview(context, adminUrl, options = {}) {
  await logStep('Opening AI workspace pane preview...');

  const pauseMs = Math.max(1200, Number.parseInt(process.env.WP_DEPLOY_WORKSPACE_DEMO_DELAY_MS || '2600', 10) || 2600);
  const page = await context.newPage();

  try {
    await openWorkspacePreviewPage(page, adminUrl);

    await page.waitForTimeout(pauseMs);

    await previewWorkspacePaneToggle(
      page,
      [
        '.geweb-ai-sidebar .geweb-ai-panel-collapse[data-panel-toggle="left"]:not(.geweb-ai-panel-reopen)',
      ],
      'Previewing left pane collapse',
      pauseMs
    );
    await previewWorkspacePaneToggle(
      page,
      [
        '.geweb-ai-sidebar .geweb-ai-panel-reopen--left[data-panel-toggle="left"]',
      ],
      'Previewing left pane expand',
      pauseMs
    );
    await previewWorkspacePaneToggle(
      page,
      [
        '.geweb-ai-sources-panel .geweb-ai-panel-collapse[data-panel-toggle="right"]:not(.geweb-ai-panel-reopen)',
      ],
      'Previewing right pane collapse',
      pauseMs
    );
    await previewWorkspacePaneToggle(
      page,
      [
        '.geweb-ai-sources-panel .geweb-ai-panel-reopen--right[data-panel-toggle="right"]',
      ],
      'Previewing right pane expand',
      pauseMs
    );
    await page.waitForTimeout(pauseMs);
  } finally {
    await page.close().catch(() => {});
  }
}

async function runNarrowDesktopWorkspacePreview(context, adminUrl) {
  await logStep('Opening narrow desktop AI workspace preview...');

  const pauseMs = Math.max(1400, Number.parseInt(process.env.WP_DEPLOY_WORKSPACE_DEMO_DELAY_MS || '2600', 10) || 2600);
  const page = await context.newPage();

  try {
    const viewport = getPixel9aLikeViewport(false);
    await page.setViewportSize(viewport);
    await logStep(`Previewing desktop site at mobile-sized viewport ${viewport.width}x${viewport.height}`);
    await openWorkspacePreviewPage(page, adminUrl);
    await page.waitForTimeout(pauseMs * 2);
  } finally {
    await page.close().catch(() => {});
  }
}

async function runMobileWorkspacePanePreview(browser, sourceContext, adminUrl) {
  await logStep('Opening mobile AI workspace preview...');

  const playwright = require('playwright');
  const baseDevice = playwright.devices['Pixel 7'] || playwright.devices['Pixel 5'] || {};
  const pauseMs = Math.max(1400, Number.parseInt(process.env.WP_DEPLOY_WORKSPACE_DEMO_DELAY_MS || '2600', 10) || 2600);
  const mobilePauseMs = Math.max(pauseMs * 2, Number.parseInt(process.env.WP_DEPLOY_WORKSPACE_MOBILE_DEMO_DELAY_MS || '5200', 10) || 5200);
  const storageState = await sourceContext.storageState();
  const portraitContext = await browser.newContext({
    ...getPixel9aLikeDevice(baseDevice, false),
    storageState,
  });
  const landscapeContext = await browser.newContext({
    ...getPixel9aLikeDevice(baseDevice, true),
    storageState,
  });

  try {
    const portraitPage = await portraitContext.newPage();
    await logStep('Previewing Pixel 9a-like portrait mode');
    await openWorkspacePreviewPage(portraitPage, adminUrl);
    await previewWorkspacePaneToggle(
      portraitPage,
      [
        '.geweb-ai-sidebar .geweb-ai-panel-collapse[data-panel-toggle="left"]:not(.geweb-ai-panel-reopen)',
      ],
      'Previewing mobile left pane collapse',
      mobilePauseMs
    );
    await previewWorkspacePaneToggle(
      portraitPage,
      [
        '.geweb-ai-sidebar .geweb-ai-panel-reopen--left[data-panel-toggle="left"]',
      ],
      'Previewing mobile left pane expand',
      mobilePauseMs
    );
    await previewWorkspacePaneToggle(
      portraitPage,
      [
        '.geweb-ai-sources-panel .geweb-ai-panel-collapse[data-panel-toggle="right"]:not(.geweb-ai-panel-reopen)',
      ],
      'Previewing mobile right pane collapse',
      mobilePauseMs
    );
    await previewWorkspacePaneToggle(
      portraitPage,
      [
        '.geweb-ai-sources-panel .geweb-ai-panel-reopen--right[data-panel-toggle="right"]',
      ],
      'Previewing mobile right pane expand',
      mobilePauseMs
    );
    await portraitPage.waitForTimeout(mobilePauseMs);
    await portraitPage.close().catch(() => {});

    const landscapePage = await landscapeContext.newPage();
    await logStep('Previewing Pixel 9a-like landscape mode');
    await openWorkspacePreviewPage(landscapePage, adminUrl);
    await previewWorkspacePaneToggle(
      landscapePage,
      [
        '.geweb-ai-sidebar .geweb-ai-panel-collapse[data-panel-toggle="left"]:not(.geweb-ai-panel-reopen)',
      ],
      'Previewing mobile landscape left pane collapse',
      mobilePauseMs
    );
    await previewWorkspacePaneToggle(
      landscapePage,
      [
        '.geweb-ai-sidebar .geweb-ai-panel-reopen--left[data-panel-toggle="left"]',
      ],
      'Previewing mobile landscape left pane expand',
      mobilePauseMs
    );
    await previewWorkspacePaneToggle(
      landscapePage,
      [
        '.geweb-ai-sources-panel .geweb-ai-panel-collapse[data-panel-toggle="right"]:not(.geweb-ai-panel-reopen)',
      ],
      'Previewing mobile landscape right pane collapse',
      mobilePauseMs
    );
    await previewWorkspacePaneToggle(
      landscapePage,
      [
        '.geweb-ai-sources-panel .geweb-ai-panel-reopen--right[data-panel-toggle="right"]',
      ],
      'Previewing mobile landscape right pane expand',
      mobilePauseMs
    );
    await landscapePage.waitForTimeout(mobilePauseMs);
    await landscapePage.close().catch(() => {});
  } finally {
    await portraitContext.close().catch(() => {});
    await landscapeContext.close().catch(() => {});
  }
}

async function runTabletClassicSearchTogglePreview(browser, sourceContext, adminUrl) {
  await logStep('Opening tablet classic search toggle preview...');

  const playwright = require('playwright');
  const tabletDevice = playwright.devices['iPad Pro 11'] || playwright.devices['iPad (gen 7)'] || {};
  const pauseMs = Math.max(1400, Number.parseInt(process.env.WP_DEPLOY_WORKSPACE_DEMO_DELAY_MS || '2600', 10) || 2600);
  const storageState = await sourceContext.storageState();
  const context = await browser.newContext({
    ...tabletDevice,
    storageState,
  });

  try {
    const page = await context.newPage();
    await logStep('Previewing iPad-sized classic search toggle');
    await openWorkspacePreviewPage(page, adminUrl);

    const toolbarToggle = page.locator('#geweb-ai-toggle-search-panel').first();
    const searchPanel = page.locator('.geweb-ai-search-results-panel').first();
    const searchForm = searchPanel.locator('.geweb-ai-inline-search-form').first();
    const searchInput = searchForm.locator('input[name="s"]').first();

    await expectVisible(toolbarToggle, 15000, 'Expected the classic search toolbar toggle to become visible on the tablet workspace preview.');

    const panelStartsHidden = await searchPanel.evaluate((element) => element.classList.contains('is-hidden'));
    if (panelStartsHidden) {
      await logStep('Verified tablet classic search panel starts hidden');

      await logStep('Previewing tablet classic search panel reveal');
      await toolbarToggle.click();
      await expectVisible(searchPanel, 15000, 'Expected the classic search panel to become visible after clicking the toolbar magnifying-glass.');
      await expectVisible(searchForm, 15000, 'Expected the inline classic search form to become visible after opening the search panel.');
      await expectVisible(searchInput, 15000, 'Expected the inline classic search input to become visible after opening the search panel.');
      await logStep('Verified tablet classic search panel is visible with inline search input');
      await page.waitForTimeout(pauseMs);

      await logStep('Previewing tablet classic search panel hide');
      await toolbarToggle.click();
      await expectHidden(searchPanel, 15000, 'Expected the classic search panel to hide again after clicking the toolbar magnifying-glass a second time.');
      await logStep('Verified tablet classic search panel hides again');
    } else {
      await expectVisible(searchPanel, 15000, 'Expected the classic search panel to be visible on the tablet workspace preview.');
      await expectVisible(searchForm, 15000, 'Expected the inline classic search form to be visible on the tablet workspace preview.');
      await expectVisible(searchInput, 15000, 'Expected the inline classic search input to be visible on the tablet workspace preview.');
      await logStep('Verified tablet classic search panel starts visible with inline search input');
      await page.waitForTimeout(pauseMs);

      await logStep('Previewing tablet classic search panel hide');
      await toolbarToggle.click();
      await expectHidden(searchPanel, 15000, 'Expected the classic search panel to hide after clicking the toolbar magnifying-glass.');
      await logStep('Verified tablet classic search panel hides');
      await page.waitForTimeout(pauseMs);

      await logStep('Previewing tablet classic search panel reveal');
      await toolbarToggle.click();
      await expectVisible(searchPanel, 15000, 'Expected the classic search panel to become visible again after clicking the toolbar magnifying-glass a second time.');
      await expectVisible(searchForm, 15000, 'Expected the inline classic search form to become visible again after reopening the search panel.');
      await expectVisible(searchInput, 15000, 'Expected the inline classic search input to become visible again after reopening the search panel.');
      await logStep('Verified tablet classic search panel shows again with inline search input');
    }
    await page.waitForTimeout(pauseMs);
    await page.close().catch(() => {});
  } finally {
    await context.close().catch(() => {});
  }
}

async function run() {
  const deployStartedAt = Date.now();
  let chromium;
  const adminUrl = requireEnv('WP_ADMIN_URL');
  const username = requireEnv('WP_USERNAME');
  const password = requireEnv('WP_PASSWORD');
  const uiTestMode = isUiTestMode();
  let zipPath = process.env.WP_PLUGIN_ZIP;
  let zipBuildTask = null;
  let zipBuildLoggedTask = null;

  await logStep(`Environment checks completed in ${formatDuration(startupStartedAt)}`);
  await logStep(`Run mode: ${uiTestMode ? 'ui-test' : 'deploy'}`);

  if (uiTestMode) {
    zipPath = '';
  } else if (zipPath) {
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
      headless: process.env.PW_HEADLESS === 'true',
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

    if (!uiTestMode) {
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

        const pluginRow = page.locator('tr[data-slug="geweb-ai-search"]').first();
        await expectVisible(pluginRow, 15000, 'Expected the geweb-ai-search plugin row to be visible.');

        const deactivateLink = pluginRow.locator('a').filter({ hasText: /deactivate|deactiveren/i }).first();
        await expectVisible(deactivateLink, 15000, 'Expected the geweb-ai-search plugin to be active.');
      });

      await timedStep('Post-deploy verification', async () => {
        await runPostDeployVerification(context, adminUrl);
      });
    } else {
      await logStep('Skipping upload and optimistic-lock verification in ui-test mode');
    }

    if (uiTestMode) {
      await timedStep('Cross-site login/session regression scenario', async () => {
        await runCrossSiteSessionRegression(page, adminUrl, username, password);
      });
    }

    await timedStep('AI workspace pane preview', async () => {
      await runWorkspacePanePreview(context, adminUrl);
    });

    await timedStep('Tablet classic search toggle preview', async () => {
      await runTabletClassicSearchTogglePreview(browser, context, adminUrl);
    });

    if (uiTestMode) {
      await timedStep('Narrow desktop AI workspace preview', async () => {
        await runNarrowDesktopWorkspacePreview(context, adminUrl);
      });

      await timedStep('Mobile AI workspace pane preview', async () => {
        await runMobileWorkspacePanePreview(browser, context, adminUrl);
      });
    }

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
