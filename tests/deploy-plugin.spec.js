const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

function requireEnv(name) {
  const value = process.env[name];

  if (!value) {
    if (name === 'WP_PASSWORD') {
      throw new Error(
        'Missing WP_PASSWORD. Set it in the Geweb AI Search VS Code extension or supply it through your shell session.'
      );
    }

    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

function buildPluginZip() {
  const scriptPath = path.join(__dirname, '..', 'scripts', 'build-plugin-zip.sh');

  return execFileSync('bash', [scriptPath], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
  }).trim();
}

async function logStep(step) {
  console.log(`\n[${new Date().toLocaleTimeString('en-GB', { hour12: false })}] [deploy] ${step}`);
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
    } catch (error) {
      // Non-fatal; continue without blocking login.
    }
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
  await expect(page.locator('#wpadminbar, body.wp-admin, #adminmenuwrap').first()).toBeVisible({ timeout: 30000 });
  await expect
    .poll(async () => hasLoggedInCookie(page), {
      timeout: 15000,
      message: 'Expected a WordPress logged-in cookie after login.',
    })
    .toBe(true);
}

async function ensureUploadPage(page, uploadUrl) {
  const fileInput = page.locator('input[type="file"]').first();

  if (await fileInput.isVisible().catch(() => false)) {
    return fileInput;
  }

  await logStep('Upload form not visible yet; reopening plugin upload page');
  await page.goto(uploadUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle');

  if (page.url().includes('wp-login.php')) {
    throw new Error(`WordPress redirected back to login while opening the upload page: ${page.url()}`);
  }

  await expect(fileInput).toBeVisible({ timeout: 30000 });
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
  await page.waitForLoadState('networkidle');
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

test('upload and activate the current plugin build in WordPress admin', async ({ page }) => {
  const deployStartedAt = Date.now();
  const adminUrl = requireEnv('WP_ADMIN_URL');
  const username = requireEnv('WP_USERNAME');
  const password = requireEnv('WP_PASSWORD');
  let zipPath = process.env.WP_PLUGIN_ZIP;

  try {
    if (zipPath) {
      await logStep(`Using prebuilt plugin zip ${zipPath}`);
    } else {
      zipPath = await timedStep('Building plugin zip', async () => buildPluginZip());
      await logStep(`Built plugin zip ${zipPath}`);
    }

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
      await page.waitForLoadState('networkidle');
    });

    const fileInput = await ensureUploadPage(page, uploadUrl);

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
      await page.waitForLoadState('networkidle');
    });

    const replaceLink = page.locator('a').filter({ hasText: /replace current with uploaded|huidige vervangen door geuploade|vervang.*geuploade|replace/i }).first();
    const replaceButton = page.locator('button, input[type="submit"]').filter({ hasText: /replace current with uploaded|huidige vervangen door geuploade|vervang.*geuploade|replace/i }).first();

    if (await replaceLink.isVisible().catch(() => false)) {
      await timedStep('Replacing existing plugin with uploaded zip', async () => {
        await replaceLink.click();
        await page.waitForLoadState('networkidle');
      });
    } else if (await replaceButton.isVisible().catch(() => false)) {
      await timedStep('Replacing existing plugin with uploaded zip', async () => {
        await replaceButton.click();
        await page.waitForLoadState('networkidle');
      });
    }

    const activateLink = page.locator('a').filter({ hasText: /activate plugin|plugin activeren|activeren/i }).first();
    if (await activateLink.isVisible().catch(() => false)) {
      await timedStep('Activating plugin', async () => {
        await activateLink.click();
        await page.waitForLoadState('networkidle');
      });
    }

    await timedStep('Verifying plugin is active', async () => {
      await page.goto(new URL('plugins.php', adminUrl).toString(), {
        waitUntil: 'domcontentloaded',
      });

      const pluginRow = page.locator('tr').filter({ hasText: 'Geweb AI Search' }).first();
      await expect(pluginRow).toBeVisible();

      const deactivateLink = pluginRow.locator('a').filter({ hasText: /deactivate|deactiveren/i }).first();
      await expect(deactivateLink).toBeVisible();
    });
    await logStep(`Deploy finished in ${formatDuration(deployStartedAt)}`);
  } catch (error) {
    await logStep(`Deploy failed after ${formatDuration(deployStartedAt)}`);
    await maybeHoldBrowserOpen(page, error);
    throw error;
  }
});
