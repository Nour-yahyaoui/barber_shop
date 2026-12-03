import { chromium } from 'playwright';
import c from '@sparticuz/chromium';
import AxeBuilder from '@axe-core/playwright';
import assert from 'node:assert/strict';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || (await c.executablePath()),
  args: c.args,
});
const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await context.newPage();
let violations = [];
async function audit(name) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  violations.push(
    ...result.violations.map((v) => ({
      screen: name,
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.map((n) => ({ target: n.target, summary: n.failureSummary })),
    })),
  );
}
try {
  await page.goto(process.env.TEST_ORIGIN || 'http://127.0.0.1:3000');
  await page.getByRole('button', { name: 'Réserver', exact: true }).first().waitFor();
  await audit('home-mobile-light');
  await page.setViewportSize({ width: 1440, height: 1100 });
  await audit('home-desktop-light');
  await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
  await audit('login');
  await page.getByRole('button', { name: 'Je suis client', exact: false }).click();
  await page.locator('.desktop-nav').getByRole('button', { name: 'Mes récompenses' }).click();
  await audit('loyalty');
  await page.getByRole('button', { name: 'Activer le thème sombre', exact: true }).click();
  await audit('loyalty-dark');
  await page.getByRole('button', { name: 'العربية', exact: true }).click();
  await audit('loyalty-arabic-dark');
  console.log(JSON.stringify(violations, null, 2));
  assert.equal(violations.length, 0, 'Accessibility issues must be reviewed');
  console.log(
    'PASS: automated axe scans on six light/dark/mobile/Arabic/login/loyalty states. Not a full manual accessibility certification.',
  );
} finally {
  await browser.close();
}
