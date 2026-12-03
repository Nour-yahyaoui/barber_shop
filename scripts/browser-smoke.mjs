import { chromium } from 'playwright';
import serverless from '@sparticuz/chromium';
import { strict as assert } from 'node:assert';
import { mkdir } from 'node:fs/promises';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || (await serverless.executablePath()),
  args: serverless.args,
  headless: true,
});
const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const origin = process.env.TEST_ORIGIN || 'http://127.0.0.1:3000';
await mkdir('.cache/screens', { recursive: true });
try {
  await page.goto(origin);
  await page.getByRole('button', { name: 'Réserver', exact: true }).first().waitFor();
  await page.screenshot({ path: '.cache/screens/home-desktop.png', fullPage: true });
  await page.getByRole('button', { name: 'Ajouter aux favoris' }).first().click();
  await page.getByRole('button', { name: 'Mes favoris', exact: true }).click();
  assert.equal(await page.locator('.shop-card').count(), 1);
  await page.getByRole('button', { name: 'Tous les salons', exact: true }).click();
  await page.getByRole('button', { name: 'Réserver', exact: true }).first().click();
  await page.getByRole('button', { name: 'Je suis client', exact: false }).click();
  await page.getByRole('button', { name: 'Confirmer mon rendez-vous' }).waitFor();
  await page.getByRole('button', { name: 'Confirmer mon rendez-vous' }).click();
  await page.getByText('C’est réservé !', { exact: false }).waitFor();
  assert.equal(await page.locator('.booking-card').count(), 2);
  await page.getByRole('button', { name: 'Donner mon avis' }).click();
  await page.getByRole('button', { name: '4 / 5' }).click();
  await page.getByText('Merci ! Votre avis', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Changer de rôle' }).click();
  await page.getByRole('button', { name: 'Je suis barbier', exact: false }).click();
  await page.getByRole('heading', { name: 'À vos ciseaux, Karim.' }).waitFor();
  await page.screenshot({ path: '.cache/screens/barber-desktop.png', fullPage: true });
  const yassine = page
    .locator('.booking-card')
    .filter({ has: page.getByRole('heading', { name: 'Yassine', exact: true }) })
    .filter({ has: page.getByRole('button', { name: 'Accepter', exact: true }) });
  await yassine.getByRole('button', { name: 'Accepter', exact: true }).click();
  const accepted = page
    .locator('.booking-card')
    .filter({ has: page.getByRole('heading', { name: 'Yassine', exact: true }) })
    .filter({ has: page.getByRole('button', { name: 'Terminer & encaisser' }) });
  await accepted.getByRole('button', { name: 'Terminer & encaisser' }).click();
  await page.getByRole('button', { name: 'Oui, séance payée et terminée' }).click();
  await page.getByText('Séance terminée et paiement confirmé.', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Valider la séance payée', exact: true }).click();
  await page.getByText('Parrainage confirmé', { exact: false }).waitFor();
  await page.locator('.desktop-nav').getByRole('button', { name: 'Mon salon' }).click();
  await page.getByRole('switch', { name: 'Simuler un compte impayé' }).click();
  await page.locator('.desktop-nav').getByRole('button', { name: 'Mon agenda' }).click();
  await page.getByRole('heading', { name: 'Tout est prêt. Il ne manque que vous.' }).waitFor();
  const lockCheck = await page.evaluate(async () => {
    const response = await fetch('/api/demo/referral-completed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Barber-Client': 'web' },
      body: '{}',
    });
    return response.status;
  });
  assert.equal(lockCheck, 402);
  await page.screenshot({ path: '.cache/screens/locked-desktop.png', fullPage: true });
  await page.getByRole('button', { name: 'Découvrir mon espace' }).click();
  await page.getByRole('button', { name: 'Réactiver la démo gratuite' }).click();
  await page.getByRole('button', { name: 'Changer de rôle' }).click();
  await page.getByRole('button', { name: 'Je suis client', exact: false }).click();
  await page.locator('.desktop-nav').getByRole('button', { name: 'Mes récompenses' }).click();
  await page.getByRole('heading', { name: 'Chaque visite compte.' }).waitFor();
  await page.screenshot({ path: '.cache/screens/loyalty-desktop.png', fullPage: true });
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `Loyalty overflow at ${width}`,
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.bottom-nav').getByRole('button', { name: 'Explorer', exact: true }).click();
  await page.getByRole('button', { name: 'Réserver', exact: true }).first().waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: '.cache/screens/home-mobile.png', fullPage: true });
  await page.getByRole('button', { name: 'العربية', exact: true }).click();
  assert.equal(await page.locator('html').getAttribute('lang'), 'ar');
  assert.ok((await page.locator('bdi[dir="rtl"]').count()) > 10);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: '.cache/screens/home-arabic.png', fullPage: true });
  await page.getByRole('button', { name: 'الوضع الداكن', exact: true }).click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await page.screenshot({ path: '.cache/screens/home-dark.png', fullPage: true });
  await page.goto(`${origin}/salons/atelier-du-barbier`);
  await page.getByRole('heading', { name: 'L’Atelier du Barbier', exact: true }).waitFor();
  await page.getByRole('link', { name: 'Réserver mon rendez-vous' }).click();
  await page.getByRole('button', { name: 'تأكيد موعدي' }).waitFor();
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log(
    'PASS: discovery, favorites, demo auth, booking, rating, barber acceptance/completion, referral, server lock, mobile, Arabic, dark mode, public salon booking',
  );
} finally {
  await browser.close();
}
