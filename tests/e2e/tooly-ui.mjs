/**
 * UI-Test der Tooly-Integration gegen den laufenden Vite-Dev-Server (Standard: http://localhost:3000).
 * Das Tauri-Backend wird durch tauri-mock.mjs ersetzt. Ausführung: `bun run test:e2e`.
 * Browser: System-Chrome (CHROME_PATH) oder der von Playwright gebundene Chromium.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { tauriMockScript, defaultSeed } from './tauri-mock.mjs';

const URL = process.env.TOOLY_E2E_URL ?? 'http://localhost:3000/';
const executablePath = process.env.CHROME_PATH || undefined;

let browser;
let page;
let pageErrors = [];

async function freshPage(seed = defaultSeed()) {
  if (page) await page.close();
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const { fn, arg } = tauriMockScript(seed);
  await page.addInitScript(fn, arg);
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.getByText('erster Clip aus dem Browser').first().waitFor();
  return page;
}

const calls = () => page.evaluate(() => window.__toolyCalls.slice());

before(async () => {
  browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
});

after(async () => {
  if (page) await page.close();
  if (browser) await browser.close();
});

test('Einträge aus dem Backend erscheinen in der Liste', async () => {
  await freshPage();
  assert.ok(await page.getByText('angeheftete Notiz').first().isVisible());
  assert.deepEqual(pageErrors, []);
});

test('history-changed lädt den Verlauf neu', async () => {
  await freshPage();
  await page.evaluate(() => window.__toolyAddEntry('neuer Clip von Tooly'));
  await page.getByText('neuer Clip von Tooly').first().waitFor({ timeout: 5000 });
  assert.deepEqual(pageErrors, []);
});

test('Kopieren ruft copy_text mit dem Eintragstext auf', async () => {
  await freshPage();
  // Die Schnellaktionen sind per CSS nur bei Hover/Fokus des Eintrags sichtbar.
  await page.getByText('erster Clip aus dem Browser', { exact: true }).first().hover();
  await page.getByRole('button', { name: 'erster Clip aus dem Browser kopieren', exact: true }).click();
  await page.waitForFunction(() => window.__toolyCalls.some((c) => c.cmd === 'copy_text'));
  const copied = (await calls()).filter((c) => c.cmd === 'copy_text');
  assert.equal(copied.length, 1);
  assert.equal(copied[0].text, 'erster Clip aus dem Browser');
});

test('übersprungener Eintrag zeigt einen Hinweis', async () => {
  await freshPage();
  await page.evaluate(() => window.__toolyEmit('tooly://skipped', { kind: 'passwordManagerHint' }));
  await page.getByText('Passwort erkannt: Eintrag wurde nicht gespeichert.').waitFor({ timeout: 5000 });
  assert.deepEqual(pageErrors, []);
});

test('Einstellungen: Regel hinzufügen und speichern sendet update_settings', async () => {
  await freshPage();
  await page.getByRole('button', { name: 'Menü & CopyQ-Optionen' }).click();
  await page.getByText('Einstellungen öffnen').first().click();
  const panel = page.getByTestId('tooly-panel');
  await panel.waitFor({ timeout: 5000 });

  await page.getByTestId('tooly-rule-name').fill('Interne Kennung');
  await page.getByTestId('tooly-rule-pattern').fill('^INT-[0-9]{6}$');
  await page.getByTestId('tooly-rule-add').click();
  await page.getByTestId('tooly-save').click();

  await page.waitForFunction(() => window.__toolyCalls.some((c) => c.cmd === 'update_settings'));
  const saved = (await calls()).filter((c) => c.cmd === 'update_settings').at(-1).settings;
  const names = saved.rules.map((r) => r.name);
  assert.ok(names.includes('API-Token'), 'bestehende Regel bleibt erhalten');
  assert.ok(names.includes('Interne Kennung'), 'neue Regel wird gesendet');
  assert.deepEqual(pageErrors, []);
});
