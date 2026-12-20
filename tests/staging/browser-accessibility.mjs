import assert from 'node:assert/strict';
import { chromium, firefox, webkit } from 'playwright';
import axe from 'axe-core';

// Small public-entry smoke on independent engines; the comprehensive workflow
// remains in the existing Chromium rehearsal. No real provider requests.
export async function verifyBrowserAccessibility({ appOrigin, apiUrl }) {
  const results = [];
  for (const engine of [chromium, firefox, webkit]) {
    console.log('ACTV focused browser: ' + engine.name());
    const browser = await engine.launch({ headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        return [appOrigin, new URL(apiUrl).origin].includes(url.origin) || ['data:', 'blob:'].includes(url.protocol)
          ? route.continue() : route.abort('blockedbyclient');
      });
      const page = await context.newPage();
      const navigation = await page.goto(appOrigin + '/mi-actv', { waitUntil: 'domcontentloaded', timeout: 90000 });
      assert(navigation?.ok(), engine.name());
      const email = page.getByLabel('Correo electrónico', { exact: true }).first();
      await email.waitFor({ timeout: 60000 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), engine.name());
      const passwordMode = page.getByRole('button', { name: 'Entrar con contraseña', exact: true });
      await passwordMode.focus();
      await page.keyboard.press('Enter');
      await page.getByLabel('Contraseña', { exact: true }).waitFor();
      let accessibility = null;
      if (engine.name() === 'chromium') {
        await page.addScriptTag({ content: axe.source });
        accessibility = await page.evaluate(async () => {
          const result = await window.axe.run({ runOnly: { type: 'rule', values: [
            'button-name', 'link-name', 'label', 'image-alt', 'aria-allowed-attr', 'aria-valid-attr-value',
            'document-title', 'html-has-lang', 'duplicate-id-aria', 'input-button-name', 'select-name',
          ] } });
          return { passed: result.passes.length, violations: result.violations.map(item => ({ id: item.id, targets: item.nodes.map(node => node.target) })) };
        });
        assert.deepEqual(accessibility.violations, [], `${engine.name()} accessibility checks: ${JSON.stringify(accessibility.violations)}`);
      }
      results.push({ engine: engine.name(), version: browser.version(), mobileWidth: 390, keyboard: true, accessibility });
      await context.close();
    } finally { await browser.close(); }
  }
  return results;
}
