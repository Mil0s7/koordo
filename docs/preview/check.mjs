// Checks the app in the preview: real components and styles, simulated backend, no network.
// npm run frontend:check                      everything
// npm run frontend:check -- states            every integration state
// npm run frontend:check -- behaviour         keyboard and regression tests
// npm run frontend:check -- screens           four themes, three window sizes, axe and screenshots
// npm run frontend:check -- screens accept    also writes the accessibility problems found to known-issues.json
import { chromium } from 'playwright-core';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { frame, mcp } from '../frontend-map.mjs';
import { tests } from './behaviour.mjs';
import { SERVICES } from '../../src/state/services.ts';

export const THEMES = ['plum', 'dark', 'gray', 'light'];
const SIZES = [[900, 500], [1280, 800], [1920, 1080]]; // smallest allowed, default (tauri.conf.json), large
const KNOWN = new URL('known-issues.json', import.meta.url);
const SHOTS = fileURLToPath(new URL('../../node_modules/.cache/koordo-preview/', import.meta.url));
const axeSource = readFileSync(new URL(import.meta.resolve('axe-core/axe.min.js')), 'utf8');
const args = process.argv.slice(2);
const chosen = args.filter(arg => arg !== 'accept');
const wants = part => !chosen.length || chosen.includes(part);

// Chrome and Edge share their engine with WebView2, the window of the real app on Windows.
const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch({ channel: 'msedge' }));
const failed = [], unanswered = new Set();

/** Opens one scene in its own clean window. Page and console errors, network requests and unknown commands count as failures. */
async function open(id, { theme = 'plum', lang = 'pl', state, size: [width, height] = SIZES[1] } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, bypassCSP: true, offline: true });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.problems = [];
  page.on('pageerror', error => page.problems.push('błąd strony: ' + error.message));
  page.on('console', message => message.type() === 'error' && page.problems.push('błąd w konsoli: ' + message.text().split('\n')[0]));
  page.on('request', request => /^(data|blob|about):/.test(request.url()) || page.problems.push('zapytanie do sieci: ' + request.url()));
  try {
    await page.setContent(frame.replace('__SCENE__', () => JSON.stringify({ id, theme, lang, state }).replaceAll('<', '\\u003c')));
    await page.waitForSelector('#root > *');
  } catch (error) {
    // the caller never gets this page, so nobody else would close it
    await context.close();
    throw error;
  }
  return page;
}
async function finish(page) {
  for (const cmd of await page.evaluate(() => window.preview.unanswered)) unanswered.add(cmd);
  await page.context().close();
  if (page.problems.length) throw Error([...new Set(page.problems)].join('; '));
}
/** Runs the jobs side by side; every problem is reported, none stops the rest. Six windows keep the computer usable; twelve are only about 20% faster. */
async function run(title, jobs) {
  const started = Date.now(), before = failed.length;
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(6, Math.max(2, availableParallelism() - 4)) }, async () => {
    while (next < jobs.length) {
      const [name, job] = jobs[next++];
      let page;
      try {
        await job(async (...scene) => page = await open(...scene));
        await finish(page);
      } catch (error) {
        failed.push(`${title} · ${name}: ${error.message.split('\n')[0]}`);
        await page?.context().close();
      }
    }
  }));
  console.log(`${title}: ${jobs.length - failed.length + before}/${jobs.length} (${Math.round((Date.now() - started) / 1000)} s)`);
}

console.log('Przeglądarka: ' + browser.version());
if (wants('states')) {
  // every integration the app knows must have its states in the map
  for (const key of Object.keys(SERVICES)) if (!mcp.some(server => server.key === key)) failed.push('states · integracji nie ma w mapie, dopisz ją w docs/preview/mcp.mjs: ' + key);
  await run('states', mcp.flatMap(server => server.items.filter(item => item.see).map(item => [server.title + ' · ' + item.name, async open => {
    const page = await open(item.id, { state: item });
    let problem;
    while ((problem = await page.evaluate(() => window.preview.problem)) === undefined) await page.waitForTimeout(50);
    if (problem) throw Error(problem);
  }])));
  // every simulated command must exist in the Rust engine
  const engine = new URL('../../src-tauri/src/', import.meta.url);
  const rust = readdirSync(engine, { recursive: true }).filter(file => file.endsWith('.rs')).map(file => readFileSync(new URL(file.replaceAll('\\', '/'), engine), 'utf8')).join('\n');
  const real = new Set([...rust.matchAll(/#\[tauri::command[^\]]*\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn (\w+)/g)].map(found => found[1]));
  const fixtures = readFileSync(new URL('fixtures.js', import.meta.url), 'utf8');
  const simulated = [
    ...[...fixtures.matchAll(/case '(\w+)'/g)].map(found => found[1]),
    ...mcp.flatMap(server => server.items).flatMap(item => [...Object.keys(item.replies ?? {}), ...Object.entries(item.after ?? {}).flatMap(([cmd, then]) => [cmd, ...Object.keys(then)])]),
  ];
  for (const cmd of new Set(simulated)) if (!real.has(cmd)) failed.push('states · symulowane polecenie nie istnieje w aplikacji: ' + cmd);
}

if (wants('behaviour')) await run('behaviour', tests);

if (wants('screens')) {
  const settings = name => page => page.click(`.prefs nav button:has-text("${name}")`);
  const screens = {
    empty: ['empty'], add: ['add'], start: ['start'], chat: ['chat'], queue: ['queue'], review: ['review'], error: ['error'],
    draft: ['busy', page => page.fill('.composer textarea', 'Szkic wiadomości')],
    ideas: ['ideas'], build: ['build'], decisions: ['decisions'], workflow: ['workflow'], mcp: ['mcp'], phone: ['phone'],
    general: ['general'], account: ['account'], agents: ['opencode'], appearance: ['general', settings('Wygląd')],
    alerts: ['general', settings('Powiadomienia')], spending: ['general', settings('Zużycie i koszt')], updates: ['general', settings('Aktualizacje')],
    mobile: ['mobile'],
  };
  mkdirSync(SHOTS, { recursive: true });
  const found = {};
  await run('screens', Object.entries(screens).flatMap(([name, [id, act]]) => THEMES.flatMap(theme => (id === 'mobile' ? [[390, 844]] : SIZES).map(size => [`${name} ${theme} ${size.join('x')}`, async open => {
    const page = await open(id, { theme, size });
    await act?.(page);
    await page.waitForTimeout(700); // entry animations
    await page.screenshot({ path: `${SHOTS}${name}-${theme}-${size.join('x')}.png` });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await page.evaluate(axeSource);
    const { violations } = await page.evaluate(() => axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }));
    const counts = found[`${name} ${theme}`] ??= {};
    for (const { id: rule, nodes } of violations) counts[rule] = Math.max(counts[rule] ?? 0, nodes.length);
    if (wide > 0) throw Error(`okno przewija się w bok o ${wide} px`);
  }]))));
  // Problems already known are listed on every run; only more of them than before is a failure.
  // ponytail: compares counts, so one problem replaced by another of the same rule on the same screen goes unnoticed; store targets if that happens
  const sorted = Object.fromEntries(Object.entries(found).sort().map(([screen, counts]) => [screen, Object.fromEntries(Object.entries(counts).sort())]));
  if (args.includes('accept')) writeFileSync(KNOWN, JSON.stringify(sorted, null, 2) + '\n');
  const known = JSON.parse(readFileSync(KNOWN, 'utf8')), total = {};
  let fewer = 0;
  for (const [screen, counts] of Object.entries(sorted)) {
    for (const [rule, count] of Object.entries(counts)) {
      total[rule] = (total[rule] ?? 0) + count;
      const old = known[screen]?.[rule] ?? 0;
      if (count > old) failed.push(`axe · ${screen}: ${rule} ${old} → ${count}`);
    }
    for (const [rule, old] of Object.entries(known[screen] ?? {})) if ((counts[rule] ?? 0) < old) fewer++;
  }
  console.log('axe, znane problemy do naprawy: ' + (Object.entries(total).map(([rule, count]) => `${rule} ${count}`).join(', ') || 'brak'));
  if (fewer) console.log(`Mniej problemów niż w known-issues.json w ${fewer} miejscach. Zapisz poprawę: npm run frontend:check -- screens accept`);
  console.log('Zrzuty: ' + SHOTS);
}

await browser.close();
for (const cmd of unanswered) failed.push('podgląd nie zna polecenia: ' + cmd);
if (failed.length) {
  console.log(`\nNIEPOWODZENIA (${failed.length})\n` + failed.join('\n'));
  process.exitCode = 1;
} else console.log('\nWszystko przeszło.');
