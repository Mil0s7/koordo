// Keyboard and regression tests, run by check.mjs. Each test gets `open(scene, options)` and works on the real components.
import { mcp } from './mcp.mjs';

const has = (page, selector) => page.evaluate(selector => !!document.querySelector(selector), selector);
const works = page => has(page, '.pending');
const settle = page => page.waitForTimeout(250);
const ok = (value, message) => { if (!value) throw Error(message); };
const ready = async (open, ...scene) => { const page = await open(...scene); await page.waitForSelector('.composer textarea'); await settle(page); return page; };
const draft = '.composer textarea';

/** The "Ready to ship" card, left over from an earlier task, against what git says now. */
const SHIP = 'Gotowe do wysłania';
const git = (files, unpushed = 0) => ({ cli: true, account: 'studio', repo: 'studio/portfolio', files, skipped: 0, blocked: [], unpushed, ownEmail: false, name: 'portfolio', host: '' });
const shipping = (open, status, { replies, ...state } = {}) => ready(open, 'chat', { state: { ...state, replies: {
  load_history: JSON.stringify({ 'C:/Demo/Pracownia': { posts: [], notes: [], sessions: {}, ready: ['github', 'cloud'] } }), github: 'studio/portfolio', repo_status: status, ...replies,
} } });
const shipCard = (name, status, shown, state) => ['Gotowe do wysłania: ' + name, async open => {
  const page = await shipping(open, status, state);
  ok((await page.innerText('.messages')).includes(SHIP) === shown, shown ? 'karta zniknęła' : 'karta została');
}];

/** A second chat beside the main one. */
const second = async page => {
  await page.evaluate(() => window.preview.ui.setState(all => {
    const first = all.projects[0];
    return { ...all, projects: [{ ...first, title: 'Pierwsza' }, { ...first, chats: {}, queue: [], posts: [], title: 'Druga', config: { ...first.config, folder: first.config.folder + '/.koordo/chats/2' } }, ...all.projects.slice(1)] };
  }));
  await settle(page);
};

/** Escape closes the layer on top and leaves the agent working. */
const layer = (name, show, selector, state) => ['Escape: ' + name, async open => {
  const page = await ready(open, 'busy', { state });
  ok(await works(page), 'przygotowanie: agent nie pracuje');
  await show(page);
  await page.waitForSelector(selector);
  await page.keyboard.press('Escape');
  await settle(page);
  ok(await works(page), 'Escape zatrzymał agenta');
  ok(!(await has(page, selector)), 'warstwa została otwarta');
}];
const click = (selector, options) => page => page.click(selector, options);
const windowed = act => async page => { await page.evaluate(act); await settle(page); await page.focus(draft); };
const denied = { author: 'Maja', tool: 'claude', color: '#c27c0e', time: '10:29', created: new Date(2026, 11, 30, 10, 29).getTime(), text: 'ROBLOX_LOCAL_FILE_DENIED: assets/kura.glb' };
const picture = { author: 'Maja', color: '#c27c0e', time: '10:29', text: 'Obraz', images: ['C:/Demo/obrazy/1-x.png'] };
const LIMIT_POST = { author: 'koordo', color: '#da3e44', time: '10:29', text: 'Leon: You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 3:02 AM.' };
const question = {
  posts: [{ author: 'Maja', color: '#c27c0e', time: '10:29', text: 'Pytanie', asked: ['q'] }],
  notes: [{ id: 'q', kind: 'decision', by: 'Maja', text: 'Jak?', options: ['A', 'B'] }],
};

/** Contrast of the real colours: every background under the element is drawn, then the text. */
const contrast = (page, selector) => page.evaluate(selector => {
  const element = document.querySelector(selector);
  const paint = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const draw = color => { paint.fillStyle = color; paint.fillRect(0, 0, 1, 1); return [...paint.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const layers = [];
  for (let node = element; node; node = node.parentElement) layers.unshift(getComputedStyle(node).backgroundColor);
  const back = layers.map(draw).at(-1), front = draw(getComputedStyle(element).color);
  const light = color => color.map(x => (x /= 255) <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4).reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0);
  const [low, high] = [light(back), light(front)].sort((a, b) => a - b);
  return { back, ratio: (high + 0.05) / (low + 0.05) };
}, selector);

const press = async (page, ...keys) => { for (const key of keys) await page.keyboard.press(key); await settle(page); };
/** What has the focus, as text for messages and checks. */
const focused = page => page.evaluate(() => {
  const on = document.activeElement;
  return on === document.body ? 'body' : (on.getAttribute('aria-label') || on.querySelector('.label')?.textContent || on.innerText || on.className || on.tagName).trim().replace(/\s+/g, ' ');
});
const inside = (page, selector) => page.evaluate(selector => !!document.activeElement.closest(selector), selector);
const inWindow = (page, selector) => page.evaluate(selector => [...document.querySelectorAll(selector)].every(element => {
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
}), selector);
const called = (page, cmd) => page.evaluate(cmd => window.preview.calls.filter(x => x === cmd).length, cmd);

/** Opened with Enter: beside its button, focus inside, arrows move, Escape gives the focus back. */
const byKeys = (name, id, selector, options) => [`Menu z klawiatury: ${name}${options?.size ? ' ' + options.size.join('x') : ''}`, async open => {
  const page = await open(id, options);
  await options?.setup?.(page);
  await page.waitForSelector(selector);
  await settle(page);
  const opener = page.locator(selector).first();
  await opener.focus();
  await press(page, 'Enter');
  ok(await has(page, '.menu'), 'menu się nie otworzyło');
  ok(await inside(page, '.menu'), 'fokus nie wszedł do menu: ' + await focused(page));
  ok(await inWindow(page, '.menu'), 'menu wychodzi poza okno');
  const a = await opener.boundingBox(), b = await page.locator('.menu').first().boundingBox();
  const gap = Math.max(b.y - a.y - a.height, a.y - b.y - b.height, b.x - a.x - a.width, a.x - b.x - b.width);
  ok(gap < 16, `menu jest ${Math.round(gap)} px od przycisku`);
  const first = await focused(page);
  await press(page, 'ArrowDown');
  ok(await inside(page, '.menu') && (await focused(page) !== first || await page.locator('.menu button:not(:disabled)').count() === 1), 'strzałka w dół nie działa');
  await press(page, 'Escape');
  ok(!(await has(page, '.menu')), 'Escape nie zamknął menu');
  ok(await opener.evaluate(element => element === document.activeElement), 'fokus nie wrócił na przycisk: ' + await focused(page));
}];

/** The window keeps the focus, blocks what is behind it and gives the focus back. */
const modal = (name, id, show, selector, { size, back } = {}) => [`Okno: ${name}${size ? ' ' + size.join('x') : ''}`, async open => {
  const page = await ready(open, id, { size });
  for (let round = 0; round < 3; round++) {
    await show(page);
    await page.waitForSelector(selector);
    await settle(page);
    ok(await inside(page, selector), 'fokus początkowy jest poza oknem: ' + await focused(page));
    const named = await page.evaluate(selector => { const box = document.querySelector(selector).closest('[role=dialog]'); return box?.ariaModal === 'true' && !!box.getAttribute('aria-label'); }, selector);
    ok(named, 'okno nie ma nazwy albo aria-modal');
    ok(await page.evaluate(() => !!document.querySelector('main').closest('[inert]')), 'tło nie jest zablokowane');
    for (const key of ['Tab', 'Shift+Tab']) {
      const seen = new Set(), at = () => page.evaluate(selector => [...document.querySelectorAll(selector + ' *')].indexOf(document.activeElement), selector);
      for (let i = 0; i < (round ? 3 : 70); i++) {
        await page.keyboard.press(key);
        ok(await inside(page, selector), `${key} wyszedł z okna: ${await focused(page)}`);
        seen.add(await at());
      }
      ok(seen.size > 1, key + ' stoi w miejscu');
    }
    await press(page, 'Escape');
    ok(!(await has(page, selector)), 'Escape nie zamknął okna');
    ok(!(await has(page, '[inert]')), 'tło zostało zablokowane');
    if (back) ok(await focused(page) === back, 'fokus nie wrócił: ' + await focused(page));
  }
}];
const start = act => async page => { await page.focus(draft); await page.evaluate(act); };

const role = async (open, options) => {
  const page = await ready(open, 'busy', options);
  await page.locator('.team .dots-menu').first().focus();
  await press(page, 'Enter');
  await page.click('.menu button:has-text("Edytuj rolę")');
  await page.waitForSelector('.prefs.roles textarea');
  await settle(page);
  return page;
};
const TEXT = '.prefs.roles textarea', ASK = 'dialog[open]', UNDO = '.undo .notice';
const team = page => page.locator('.member-row b').allInnerTexts();
/** Opens the first menu that matches and picks the item that deletes. */
const remove = async (page, button, item) => {
  await page.locator(button).first().click();
  await page.locator('.menu button', { hasText: item }).last().click();
  await settle(page);
};
const leave = {
  Escape: page => press(page, 'Escape'),
  'klik obok okna': page => page.mouse.click(4, 4),
  'przycisk zamknięcia': page => page.click('.prefs.roles .x'),
  Anuluj: page => page.click('.prefs.roles .buttons button[type=button]'),
};

export const tests = [
  ['Projekt pokazuje tylko połączone konta Meta i Instagram', async open => {
    const page = await ready(open, 'chat');
    const rows = page.locator('.team button.mcp').filter({ has: page.locator('b', { hasText: /^(Meta|Instagram)$/ }) });
    const change = (folder, linked) => page.evaluate(({ folder, linked }) => {
      for (const [service, account] of [['meta', { page: 'Studio' }], ['instagram', { username: 'studio' }]]) {
        window.dispatchEvent(new CustomEvent(service + '-changed', { detail: { folder, result: linked ? account : {} } }));
      }
    }, { folder, linked });
    await page.waitForSelector('.team');
    ok(await rows.count() === 0, 'nowy projekt pokazuje niepołączone konta');
    await change('C:/Demo/Inny', true);
    await settle(page);
    ok(await rows.count() === 0, 'pojawiają się konta innego projektu');
    await change('C:/Demo/Pracownia', true);
    await rows.nth(1).waitFor();
    ok((await rows.allInnerTexts()).join(' ').includes('@studio'), 'brakuje nazwy konta');
    await change('C:/Demo/Pracownia', false);
    await rows.first().waitFor({ state: 'detached' });
  }],
  ['Meta MCP: potwierdzenie publikacji i wycofanie bez wysłania', async open => {
    const page = await open('mcp', { size: [900, 500], state: {
      replies: { remote_config: { url: 'https://demo.supabase.co', anonKey: 'demo', vault: false } },
      supabase: { 'meta-connect': { page: 'Studio', link: 'demo', agents: true,
        draft: { id: 'preview', target: 'facebook', text: 'Nowa kolekcja' } } },
    } });
    await page.evaluate(() => localStorage.setItem('koordo.meta.C:/Demo/Pracownia', 'demo'));
    const tile = page.locator('#mcp-more .mcp-tile').filter({ hasText: 'Meta' }).first();
    await tile.press('Space');
    const dialog = page.locator('.meta-dialog[open]');
    await dialog.locator('section button').last().click();
    await dialog.locator('.primary').waitFor();
    const before = await called(page, 'supabase:meta-connect');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    ok(await called(page, 'supabase:meta-connect') === before, 'Esc nie może publikować');
  }],
  ['Chat w panelu projektu rozwija rozmowy i zmienia aktywne okno', async open => {
    const page = await open('chat');
    const toggle = page.locator('.channels .channel[aria-expanded]');
    await toggle.press('Enter');
    await page.evaluate(() => window.preview.ui.setState(all => {
      const first = all.projects[0];
      const chat = { ...first, title: 'Druga', chats: {}, queue: [], posts: [], config: { ...first.config, folder: first.config.folder + '/.koordo/chats/2' } };
      return { ...all, projects: [first, chat, ...all.projects.slice(1)] };
    }));
    await page.locator('.project-chats button', { hasText: 'Druga' }).press('Space');
    await page.locator('.pane.active .chat-name', { hasText: 'Druga' }).waitFor();
    await toggle.click();
    await page.waitForSelector('.project-chats', { state: 'detached' });
  }],
  ['Rozmowy: wybrana z listy zostaje sama na ekranie, a projekt ją pamięta', async open => {
    const page = await ready(open, 'chat');
    await second(page);
    const names = async () => (await page.locator('.pane .chat-name').allInnerTexts()).join(', ');
    ok(await names() === 'Pierwsza, Druga', 'przygotowanie: ' + await names());
    await page.locator(draft).first().fill('Szkic');
    await page.click('.channels .channel[aria-expanded]');
    const pick = async name => { await page.locator('.project-chat .channel', { hasText: name }).click(); await settle(page); };
    await pick('Druga');
    ok(await names() === 'Druga', 'po wyborze drugiej: ' + await names());
    ok(await page.locator('.channels').isVisible() && await page.locator('.team').isVisible(), 'zniknęły panele');
    for (const i of [1, 0]) { await page.locator('.server').nth(i).click(); await settle(page); }
    ok(await names() === 'Druga', 'projekt nie wrócił do wybranej rozmowy: ' + await names());
    await pick('Pierwsza');
    ok(await names() === 'Pierwsza', 'po wyborze głównej: ' + await names());
    ok(await page.locator(draft).inputValue() === 'Szkic', 'zniknął szkic');
    await page.locator('[aria-label="Otwórz obok: Druga"]').press('Enter');
    await settle(page);
    ok(await names() === 'Pierwsza, Druga', 'nie otworzyło obok: ' + await names());
  }],
  ['Rozmowy: lista pokazuje gałąź, także założoną w trakcie pracy', async open => {
    const page = await ready(open, 'chat');
    await second(page);
    await page.click('.channels .channel[aria-expanded]');
    const branches = async () => { await settle(page); return (await page.locator('.project-chat small').allInnerTexts()).join(', '); };
    ok(await branches() === 'main, main', 'przed pracą: ' + await branches());
    await page.evaluate(() => {
      window.preview.replies.chat_branch = 'koordo/dodaj-cennik';
      window.preview.ui.setState(all => ({ ...all, projects: all.projects.map((p, i) => i === 1 ? { ...p, chats: { [p.config.agents[0].name]: { run: 99, steps: [], started: Date.now(), worktree: { name: '2', branch: 'koordo/dodaj-cennik' } } } } : p) }));
    });
    ok(await branches() === 'main, koordo/dodaj-cennik', 'w trakcie pracy: ' + await branches());
  }],
  ['Rozmowy: nowa z listy, a menu okien ma tylko układ', async open => {
    const page = await ready(open, 'chat', { state: { replies: { chat_open: 'C:/Demo/Pracownia/.koordo/chats/2' } } });
    ok(!(await has(page, 'button.split:not([class*=side-])')), 'przycisk układu przy jednym oknie');
    await page.click('.channels .channel[aria-expanded]');
    await page.locator('.project-chats .new-chat').press('Enter');
    await settle(page);
    ok(await page.locator('.project-chat').count() === 2, 'rozmowa nie powstała');
    await page.click('button.split:not([class*=side-])');
    const menu = await page.locator('.menu').first().evaluate(el => [el.innerText, ...[...el.querySelectorAll('[aria-label], [title]')].map(x => x.ariaLabel ?? x.title)].join(' | '));
    ok(menu.includes('Siatka') && !/rozmow/i.test(menu), 'menu: ' + menu);
  }],
  ['Rozmowy: pracującej nie da się usunąć', async open => {
    const page = await ready(open, 'chat');
    await second(page);
    await page.evaluate(() => window.preview.ui.setState(all => ({ ...all, projects: all.projects.map((p, i) => i === 1 ? { ...p, chats: { [p.config.roles[0].agents?.[0]?.name ?? 'x']: { run: 99, steps: [], started: Date.now() } } } : p) })));
    await page.click('.channels .channel[aria-expanded]');
    ok(await page.locator('.project-chats .erase').isDisabled(), 'przycisk usuwania działa podczas pracy');
  }],
  ['Instagram: połączenie z okna MCP i powrót z ustawień konta', async open => {
    const page = await open('mcp', { size: [900, 500] });
    const tile = page.locator('#mcp-more .mcp-tile').filter({ hasText: 'Instagram' });
    await tile.focus();
    await page.keyboard.press('Space');
    await page.click('.instagram-dialog[open] .primary');
    await page.waitForSelector('.prefs:not(.roles)');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.prefs:not(.roles)', { state: 'detached' });
    await tile.click();
    await page.waitForSelector('.instagram-dialog[open]');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.instagram-dialog[open]', { state: 'detached' });
    ok(await tile.isVisible(), 'zamknięcie logowania zamknęło też katalog MCP');
  }],
  ['Kopiowanie samego cytatu z akapitami, emoji i hashtagami', async open => {
    const text = 'Opis posta:\n\n> Connect once. Use it with **every agent**. ⚡\n>\n> Built into Koordo.\n>\n> #codex #aiagents\n\nInna propozycja:\n\n> Druga wersja';
    const page = await ready(open, 'chat', { state: { posts: [{ author: 'Maja', time: '10:29', color: '#c27c0e', text }] } });
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => { window.copied = value; } } }));
    const buttons = page.locator('.quote-box > .copy');
    await buttons.first().focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.quote-box > [aria-label="Skopiowano"]');
    ok(await page.evaluate(() => window.copied) === 'Connect once. Use it with every agent. ⚡\n\nBuilt into Koordo.\n\n#codex #aiagents', 'schowek zawiera zły fragment lub formatowanie');
    await buttons.last().click();
    ok(await page.evaluate(() => window.copied) === 'Druga wersja', 'drugi cytat kopiuje pierwszy');
  }],
  ['Roblox: dostęp przyznany, wyłączony MCP i kilka gier', async open => {
    const replies = {
      mcp_servers: [{ name: 'roblox', editor: true, target: 'StudioMCP' }], editor_check: ['Farma'],
      roblox_assets: { path: 'C:/Demo/Pracownia/assets', exists: true, games: [{ id: 'a', name: 'Farma', allowed: true }] },
    };
    const page = await ready(open, 'chat', { state: { mcp: ['roblox'], posts: [denied], replies } });
    const card = page.locator('[data-card="roblox-assets"]');
    ok(await page.evaluate(() => window.preview.calls.includes('roblox_assets')), 'Brak kontroli dostępu');
    ok(!await card.count(), 'Niepotrzebna karta po udostępnieniu folderu');
    await page.evaluate(() => {
      window.preview.replies.roblox_assets.games.push({ id: 'b', name: 'Park', allowed: false });
      window.dispatchEvent(new Event('focus'));
    });
    await card.getByRole('combobox').selectOption('b');
    await card.getByText('Kopiuj ścieżkę').waitFor();
    await card.getByRole('combobox').selectOption('a');
    await card.getByText('Studio może importować', { exact: false }).waitFor();
    const off = await ready(open, 'chat', { state: { mcp: ['!roblox'], replies } });
    ok(!await off.evaluate(() => window.preview.calls.includes('roblox_assets')), 'Wyłączona integracja sprawdziła folder');
  }],
  ['Roblox: istniejący projekt, folder assets i potwierdzenie dostępu', async open => {
    const access = { path: 'C:/Demo/Pracownia/assets', exists: false, games: [{ id: 'a', name: 'Farma', allowed: false }] };
    const replies = { mcp_servers: [{ name: 'roblox', editor: true, target: 'StudioMCP' }], editor_check: ['Farma'], roblox_assets: access };
    const plain = await ready(open, 'chat', { state: { mcp: ['roblox'], replies } });
    ok(!await plain.locator('[data-card="roblox-assets"]').count(), 'Karta bez odrzuconego importu');
    const after = { author: 'koordo', color: '#c27c0e', time: '10:31', created: denied.created + 120000, text: 'Późniejsza wiadomość' };
    const page = await ready(open, 'chat', { state: { mcp: ['roblox'], posts: [{ ...after, time: '10:28', created: denied.created - 60000, text: 'Wcześniejsza wiadomość' }, denied, after], replies } });
    const card = page.locator('[data-card="roblox-assets"]');
    await card.waitFor();
    ok((await card.locator('header time').innerText()).includes('10:29'), 'Karta bez godziny odmowy');
    const text = await page.innerText('.messages');
    ok(text.indexOf('kura.glb') < text.indexOf('Dostęp do plików') && text.indexOf('Dostęp do plików') < text.indexOf('Późniejsza'), 'Karta w złym miejscu');
    await page.evaluate(() => { window.preview.replies.roblox_assets.exists = true; });
    await card.getByRole('button', { name: 'Utwórz folder' }).press('Enter');
    await card.getByRole('button', { name: 'Sprawdź' }).press('Enter');
    await card.getByText('Studio nadal nie ma dostępu', { exact: false }).waitFor();
    await page.evaluate(() => {
      window.preview.replies.roblox_assets.games[0].allowed = true;
      window.dispatchEvent(new Event('focus'));
    });
    await card.getByText('Studio może importować', { exact: false }).waitFor();
    await card.getByRole('button', { name: 'Zamknij' }).press('Enter');
    await card.waitFor({ state: 'detached' });
  }],
  ['Sentry: kanał pod GitHubem i odświeżanie', async open => {
    const page = await ready(open, 'chat', { state: { replies: { github: 'studio/demo', sentry_issues: null } } });
    const row = page.locator('.channel-row:has-text("github") + .channel-row button', { hasText: 'Sentry' });
    await row.press('Enter');
    await page.waitForSelector('.sentry-channel :text("Sentry nie jest skonfigurowane")');
    await page.evaluate(() => { window.preview.replies.sentry_issues = [{ id: '1', title: 'Test failure', lastSeen: '2026-12-30T12:00:00Z', count: '2', permalink: 'https://example.org/' }]; });
    await page.click('.header .filter button');
    await page.waitForSelector('.sentry-channel .message :text("Test failure")');
    ok(await page.locator('.header .filter button').count() === 1, 'widoczny raport bez uprawnień');
  }],
  ['Udostępnianie pracy: zgoda, znacznik i wyłączenie klawiaturą', async open => {
    const page = await open('account', { state: { replies: { remote_config: { url: 'https://demo.supabase.co', anonKey: 'demo', vault: false } },
      supabase: { testers: [{ user_id: 'x' }], share_work: true } } });
    const box = page.getByRole('switch', { name: 'Udostępniaj przebieg pracy', exact: false });
    const marker = page.locator('.rail [aria-label="Udostępniasz przebieg pracy autorom Koordo"]');
    await box.waitFor();
    ok(!await box.isChecked() && await marker.count() === 0, 'udostępnianie włączone bez zgody');
    await box.focus();
    await page.keyboard.press('Space');
    await marker.waitFor();
    ok(await box.isChecked(), 'przełącznik nie pokazuje zgody');
    const metrics = page.getByRole('switch', { name: /Udostępniaj pomiary wydajności/ });
    await metrics.waitFor();
    ok(!await metrics.isChecked(), 'pomiary bez osobnej zgody');
    await metrics.press('Space');
    ok(await metrics.isChecked(), 'nie można włączyć pomiarów');
    await box.focus();
    await page.keyboard.press('Space');
    await marker.waitFor({ state: 'detached' });
    await metrics.waitFor({ state: 'detached' });
    ok(await called(page, 'supabase:share_work') === 2, 'serwer nie dostał prośby o usunięcie danych');
  }],
  ['Znajomi: status, rozmowa i „Nie przeszkadzać” z klawiatury', async open => {
    const page = await open('general', { state: { replies: { remote_config: { url: 'https://demo.supabase.co', anonKey: 'demo', vault: false } },
      supabase: { koordo_friends: { handle: 'studio', issue: null, hidden: false, links: [{ handle: 'ala', state: 'received', online: false, unread: 0 }, { handle: 'jan', state: 'friend', online: true, unread: 2 }, { handle: 'ola', state: 'friend', online: false, unread: 0 }] },
        koordo_chat: [{ id: 1, mine: false, text: 'Hej, działa?', at: '2026-12-30T12:00:00Z' }, { id: 2, mine: true, text: 'Działa', at: '2026-12-30T12:01:00Z' }] } } });
    await page.locator('.rail [aria-label="Znajomi · nieprzeczytane: 2"]').waitFor();
    const nav = page.locator('.prefs nav button:not(.me)');
    ok((await nav.nth(0).innerText()).trim() === 'Konto' && (await nav.nth(1).innerText()).startsWith('Znajomi'), 'Znajomi nie są pod Kontem');
    await nav.nth(1).focus();
    await page.keyboard.press('Enter');
    const row = page.locator('.friends .row', { hasText: 'jan' });
    ok((await row.innerText()).includes('Dostępny') && (await page.locator('.friends .row', { hasText: 'ola' }).innerText()).includes('Niedostępny'), 'zły status znajomego');
    ok(await page.locator('.friends .row', { hasText: 'ala' }).getByRole('button', { name: 'Napisz' }).count() === 0, 'można pisać do niezaakceptowanej osoby');
    await page.locator('.friends[aria-busy=false]').waitFor();
    const before = await called(page, 'supabase:koordo_friends');
    await page.getByRole('switch', { name: 'Nie przeszkadzać' }).focus();
    await page.keyboard.press('Space');
    for (let i = 0; i < 40 && await called(page, 'supabase:koordo_friends') === before; i++) await page.waitForTimeout(50);
    ok(await called(page, 'supabase:koordo_friends') === before + 1, 'zmiana statusu nie poszła');
    await row.getByRole('button', { name: 'Napisz' }).focus();
    await page.keyboard.press('Enter');
    await page.locator('.friend-chat .mine').waitFor();
    await page.locator('.rail [aria-label="Znajomi"]').waitFor();
    const read = await called(page, 'supabase:koordo_chat');
    await page.keyboard.type('Super');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.friend-chat textarea').value === '');
    ok(await called(page, 'supabase:koordo_chat') === read + 1, 'wiadomość nie poszła dokładnie raz');
    await page.getByRole('button', { name: 'Wróć do znajomych' }).click();
    await row.waitFor();
  }],
  ['Zadania testerów: lista, powód czekania i oś czasu', async open => {
    const run = { id: 'r', project_id: 'p', user_id: 'u', users: { handle: 'jan' }, agent: 'codex', model: 'gpt-5', status: 'failed', started_at: '2026-12-30T12:00:00Z', ended_at: '2026-12-30T12:01:05Z', version: '0.1.1', revision: 'abc1234', os: 'windows' };
    const entry = (kind, data) => ({ at: '2026-12-30T12:00:10Z', kind, run_id: 'r', project_id: 'p', data, users: { handle: 'jan' } });
    const page = await ready(open, 'chat', { state: { replies: { github: 'mil0s7/koordo', sentry_issues: null, remote_config: { url: 'https://demo.supabase.co', anonKey: 'demo', vault: false } },
      supabase: { testers: [{ user_id: 'x' }], tester_failures: [], runs: [run], run_events: [entry('flow', { queue: [{ from: 'Ty', to: 'Leon', waits: 'checks_running' }] }), entry('tool_failed', { why: 'Permission denied' }), entry('brand_new', { x: 1 })] } } });
    await page.locator('.channel-row button', { hasText: 'Sentry' }).press('Enter');
    await page.getByRole('button', { name: 'Zadania', exact: true }).press('Enter');
    await page.getByText('Ty → Leon: checks_running').first().waitFor();
    const task = page.locator('.tester-run summary');
    ok((await task.textContent()).includes('1 min 5 s'), 'brak czasu zadania');
    await task.focus();
    await page.keyboard.press('Enter');
    await page.locator('.tester-run .bad', { hasText: 'Permission denied' }).waitFor();
    await page.locator('.tester-run li', { hasText: 'brand_new' }).waitFor();
  }],
  ['Gra w czacie otwiera Studio klawiaturą i pokazuje błąd', async open => {
    const page = await ready(open, 'game', { state: { replies: {
      server_status: [{ folder: 'C:/Demo/Pracownia', kind: 'game', script: 'gra.rbxlx', running: false, log: '' }],
      server_start: { $fail: 'Brak Studio' },
    } } });
    const button = page.locator('.game-launch button');
    await button.focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.game-launch [role=alert]');
    ok(await button.isEnabled(), 'Nie można ponowić otwierania gry');
    ok(await page.evaluate(() => window.preview.calls.filter(c => c === 'server_start').length === 1), 'Liczba uruchomień');
  }],
  ['Blender: start z paska projektu', async open => {
    const page = await ready(open, 'chat', { state: { mcp: ['blender'], replies: {
      editor_check: [], blender_status: { installed: true, ready: true }, blender_open: { $wait: true },
    } } });
    const row = page.locator('.editor-row', { hasText: 'Blender' });
    ok(await called(page, 'blender_open') === 0, 'sam podgląd uruchomił program');
    await row.press('Enter');
    await page.waitForSelector('[data-card="blender"] button[aria-busy="true"]:disabled');
    ok(await row.isDisabled() && await called(page, 'blender_open') === 1, 'oczekiwano jednego uruchomienia');
  }],
  layer('menu adresata', click('.composer .to'), '.menu'),
  layer('menu plus', click('.composer .add'), '.menu'),
  layer('menu wiadomości', click('.message .text', { button: 'right' }), '.menu'),
  layer('menu kanału', click('main .header button:has-text("Chat")'), '.menu'),
  layer('menu układu', async page => { await second(page); await page.click('button.split:not([class*=side-])'); }, '.menu'),
  layer('menu zespołu', click('.team .dots-menu'), '.menu'),
  layer('ustawienia, fokus w polu wiadomości', windowed(() => window.preview.ui.setSettings('general')), '.prefs'),
  layer('okno MCP, fokus w polu wiadomości', windowed(() => window.preview.ui.setRole('mcp')), '.prefs'),
  layer('konfiguracja, fokus w polu wiadomości', windowed(() => window.preview.ui.setRole('start')), '.prefs'),
  layer('nowy projekt, fokus w polu wiadomości', windowed(() => window.preview.ui.setAdding(true)), '.add-project'),
  layer('karta telefonu, fokus w polu wiadomości', windowed(() => window.preview.ui.setPhone(84)), '.pop'),
  layer('powiększony obraz', click('.shot'), 'dialog.full[open]', { posts: [picture], replies: { read_image: [137, 80, 78, 71] } }),
  layer('podgląd w galerii', async page => {
    await page.click('.team-switch button:has-text("Obrazy")');
    await page.click('.images-grid button');
  }, 'dialog.picture-view[open]', { posts: [{ ...picture, images: [], text: '![Kot](public/kot.png)' }] }),
  ['Obrazy: przejście do starszej wiadomości w schowanej rozmowie', async open => {
    const page = await ready(open, 'chat');
    await page.evaluate(() => window.preview.ui.setState(state => {
      const folder = state.projects[0].config.folder;
      const next = window.preview.s.addChat(state, folder, folder + '/.koordo/chats/2', Date.now());
      const post = { author: 'Maja', time: '10:29', color: '#c27c0e', text: '![Kot](public/kot.png)' };
      next.projects[next.current].posts = [post, ...Array.from({ length: 105 }, () => ({ ...post, text: 'Dalej' }))];
      return next;
    }));
    await page.click('button[aria-label^="Schowaj:"]');
    await page.click('.team-switch button:has-text("Obrazy")');
    await page.waitForSelector('.images-grid img');
    await page.click('.images-grid button');
    await page.click('.picture-source');
    await page.waitForSelector('.message:focus .shot img[alt="Kot"]');
    ok(await page.locator('.pane').count() === 2, 'źródłowa rozmowa nadal jest schowana');
  }],
  layer('czyszczenie czatu', page => page.evaluate(() => { const button = document.querySelector('.wipe'); button.disabled = false; button.click(); }), 'dialog[open]'),
  layer('lista wzmianek', async page => { await page.click(draft); await page.keyboard.type('@'); }, '.mention-list'),
  ['Starter: kreator dostaje nazwę z listy, a zlecenie czeka niewysłane', async open => {
    const page = await open('add', { state: { replies: { starter_create: 'C:\\\\Projekty\\\\szybki' } } });
    await page.click('.option');
    await page.waitForSelector('.starters:focus');
    await page.click('[data-id="tauri-react"]');
    ok((await page.innerText('.details')).includes('Co możesz z tego zrobić'), 'karta nie otwiera strony startera');
    await page.keyboard.press('Escape');
    ok(await page.isVisible('.starters button:focus'), 'Esc nie wraca na kartę');
    await page.keyboard.press('Enter');
    await page.click('.gallery .primary');
    await page.click('.add-project .buttons button');
    await page.click('.gallery .primary');
    await page.fill('.add-project input', 'szybki');
    await page.click('.add-project .primary');
    await page.waitForSelector('.window.start');
    const text = await page.inputValue('.composer textarea');
    ok(text.includes('Tauri + React') && text.includes('Instalatory'), 'brak zlecenia w polu: ' + text);
    const service = name => page.locator('.window.start label', { hasText: name }).first();
    await service('GitHub').click();
    await service('Supabase').click();
    await page.click('.window.start .primary');
    await page.waitForSelector('.window.start', { state: 'detached' });
    const final = await page.inputValue('.composer textarea');
    ok(/Stack: .*Supabase/.test(final) && /Nie używaj: .*GitHub/.test(final), 'zlecenie nie zna wybranych usług: ' + final);
  }],
  ['Startery: AI doradza, a polecony starter otwiera się z odpowiedzi', async open => {
    const page = await open('add', { state: { answer: 'Weź `nextjs-store`.', replies: { list_dirs: { path: 'C:/Demo', parent: null, dirs: [] } } } });
    await page.click('.option');
    await page.click('.advisor-open');
    await page.keyboard.type('Sklep z kubkami');
    await page.keyboard.press('Enter');
    await page.click('.advisor-pick');
    ok((await page.innerText('.details h2')).includes('Next.js + Stripe'), 'polecony starter się nie otwiera');
    await page.click('.gallery .primary');
    await page.click('.add-project .buttons button');
    ok((await page.innerText('.advisor-log')).includes('Sklep z kubkami'), 'rozmowa zniknęła po „Wstecz”');
  }],
  ['Startery: strona każdego otwiera się i ma trzy różne szkice', async open => {
    const page = await open('add');
    await page.click('.option');
    await page.waitForSelector('.starters button');
    const bad = await page.evaluate(async () => {
      const frame = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const bad = [];
      for (const id of [...document.querySelectorAll('.starters button')].map(card => card.dataset.id)) {
        document.querySelector(`[data-id="${id}"]`)?.click();
        await frame();
        if (new Set([...document.querySelectorAll('.details figure svg')].map(svg => svg.innerHTML)).size !== 3) bad.push(id);
        document.querySelector('.gallery .buttons button')?.click();
        await frame();
      }
      return bad;
    });
    ok(!bad.length, 'nie działają: ' + bad.join(', '));
  }],
  ['Escape: menu w oknie nowego projektu zamyka tylko menu', async open => {
    const page = await open('add');
    await page.click('.option:nth-of-type(2)');
    await page.click('.pick-field');
    await page.waitForSelector('.menu');
    await page.keyboard.press('Escape');
    await settle(page);
    ok(!(await has(page, '.menu')) && await has(page, '.add-project'), 'pierwszy Escape powinien zamknąć tylko menu');
    await page.keyboard.press('Escape');
    await settle(page);
    ok(!(await has(page, '.add-project')), 'drugi Escape nie zamknął okna');
  }],
  ['Escape: odpowiedź na pytanie zostaje, agent pracuje', async open => {
    const page = await ready(open, 'busy', { state: question });
    await page.click('.question textarea');
    await page.keyboard.type('moja odpowiedź');
    await page.keyboard.press('Escape');
    await settle(page);
    ok(await works(page), 'Escape zatrzymał agenta');
    ok(await page.inputValue('.question textarea') === 'moja odpowiedź', 'odpowiedź zniknęła');
  }],
  ['Escape: anulowana zmiana nazwy czatu', async open => {
    const page = await ready(open, 'busy');
    await page.evaluate(() => window.preview.ui.setState(all => {
      const first = all.projects[0];
      const chat = { ...first, chats: {}, queue: [], posts: [], config: { ...first.config, folder: first.config.folder + '/.koordo/chats/2' } };
      return { ...all, projects: [first, chat, ...all.projects.slice(1)] };
    }));
    await page.click('button.chat-name');
    await page.keyboard.type('zzz');
    await page.keyboard.press('Escape');
    await settle(page);
    ok(await works(page), 'Escape zatrzymał agenta');
    ok(!(await page.textContent('button.chat-name')).includes('zzz'), 'nazwa się zmieniła');
  }],
  ['Escape: przytrzymany po zamknięciu menu nie zatrzymuje agenta', async open => {
    const page = await ready(open, 'busy');
    await page.click('.composer .to');
    await page.waitForSelector('.menu');
    for (let i = 0; i < 3; i++) await page.keyboard.down('Escape');
    await page.keyboard.up('Escape');
    await settle(page);
    ok(await works(page), 'Escape zatrzymał agenta');
  }],
  ['Escape: puste pole wiadomości zatrzymuje agenta', async open => {
    const page = await ready(open, 'busy');
    await page.focus(draft);
    await page.keyboard.press('Escape');
    await settle(page);
    ok(!(await works(page)), 'agent dalej pracuje');
  }],
  ['Escape: drugi po zamknięciu menu zatrzymuje agenta', async open => {
    const page = await ready(open, 'busy');
    await page.click('.composer .to');
    await page.waitForSelector('.menu');
    await page.keyboard.press('Escape');
    await settle(page);
    await page.focus(draft);
    await page.keyboard.press('Escape');
    await settle(page);
    ok(!(await works(page)), 'agent dalej pracuje');
  }],
  ...[[900, 500], [1280, 800]].map(size => [`Zatrzymaj przy szkicu ${size.join('x')}: oba przyciski, szkic zostaje`, async open => {
    const page = await ready(open, 'busy', { size });
    ok(await page.locator('.composer .send').count() === 1, 'przy pustym polu ma być jeden przycisk');
    await page.fill(draft, 'szkic');
    const fit = await page.evaluate(() => {
      const box = document.querySelector('.composer').getBoundingClientRect();
      return [...document.querySelectorAll('.composer .send')].map(b => b.getBoundingClientRect()).filter(r => r.right <= box.right && r.bottom <= box.bottom && r.width >= 24).length;
    });
    ok(fit === 2, 'przyciski się nie mieszczą');
    await page.click('.send.stop');
    await settle(page);
    ok(!(await works(page)), 'agent dalej pracuje');
    ok(await page.evaluate(() => window.preview.calls.filter(cmd => cmd === 'stop').length) === 1, 'polecenie zatrzymania powinno pójść raz');
    ok(await page.inputValue(draft) === 'szkic', 'szkic zniknął');
  }]),
  ['Obraz agenta: plik z projektu widać i można powiększyć, adres z sieci zostaje opisem', async open => {
    const text = 'Gotowe: ![Kot](public/kot.png) ![Obcy](https://example.com/a.png) ![Brak](public/brak.png)';
    const page = await ready(open, 'chat', { state: { posts: [{ author: 'Leon', color: '#9b59b6', time: '10:31', text }] } });
    await page.waitForSelector('.text .shot img[alt="Kot"]');
    ok(await page.locator('.text .shot').count() === 1, 'powinien być widoczny tylko obraz z projektu');
    const shown = await page.locator('.text:has(.shot)').textContent();
    ok(shown.includes('Obcy') && shown.includes('public/brak.png'), 'zamiast brakujących obrazów powinien być opis, a jest: ' + shown);
    await page.click('.text .shot');
    ok(await has(page, 'dialog.full[open]'), 'obraz się nie powiększył');
    await page.keyboard.press('Escape');
    await settle(page);
    ok(!(await has(page, 'dialog.full[open]')), 'Escape nie zamknął obrazu');
  }],
  ['Menu „+”: źródło obrazu zaczyna wiadomość, a opis zostaje', async open => {
    const page = await ready(open, 'chat');
    await page.fill(draft, 'kot w kapeluszu');
    for (const [source, start] of [['Codex', 'Wygeneruj obraz: '], ['Higgsfield', 'Wygeneruj obraz (Higgsfield): ']]) {
      await page.click('.composer .add');
      await page.hover('.menu button:has-text("Wygeneruj obraz")');
      await page.click(`.menu.sub button:has-text("${source}")`);
      await settle(page);
      ok(await page.inputValue(draft) === start + 'kot w kapeluszu', 'zła treść: ' + await page.inputValue(draft));
      ok(await page.evaluate(selector => document.activeElement.matches(selector), draft), 'pole wiadomości straciło fokus');
    }
  }],
  ['Klawiatura: Tab dochodzi do pola wiadomości, Enter wysyła', async open => {
    const page = await ready(open, 'chat');
    await page.evaluate(() => document.activeElement.blur());
    let found = false;
    for (let i = 0; i < 80 && !found; i++) {
      await page.keyboard.press('Tab');
      found = await page.evaluate(selector => document.activeElement.matches(selector), draft);
    }
    ok(found, 'Tab nie dochodzi do pola wiadomości');
    await page.keyboard.type('@Leon Popraw filtry');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.pending');
    ok(await page.evaluate(() => window.preview.calls.includes('send')), 'polecenie nie poszło do agenta');
  }],
  ['Zmiana szerokości obu paneli w najmniejszym oknie', async open => {
    const page = await ready(open, 'chat', { size: [900, 500] });
    for (const [side, by] of [['.channels .resize', 40], ['.edge .resize', -40]]) {
      const before = await page.evaluate(() => ['.channels', '.team'].map(panel => document.querySelector(panel).getBoundingClientRect().width));
      const edge = await page.locator(side).boundingBox();
      await page.mouse.move(edge.x + edge.width / 2, 250);
      await page.mouse.down();
      await page.mouse.move(edge.x + edge.width / 2 + by, 250, { steps: 4 });
      await page.mouse.up();
      await settle(page);
      const after = await page.evaluate(() => ['.channels', '.team'].map(panel => document.querySelector(panel)?.getBoundingClientRect().width));
      const moved = by > 0 ? 0 : 1;
      ok(after[moved] > before[moved], 'panel się nie poszerzył: ' + side);
    }
  }],
  ...['plum', 'dark', 'gray', 'light'].flatMap(theme => [
    [`Kontrast licznika decyzji: ${theme}`, async open => {
      const page = await ready(open, 'chat', { theme });
      const { back, ratio } = await contrast(page, '.channel .count');
      ok(back[0] > 150 && back[1] < 90, 'licznik nie jest czerwony: ' + back);
      ok(ratio >= 4.5, 'kontrast ' + ratio.toFixed(2));
    }],
    [`Kontrast stanu usługi MCP: ${theme}`, async open => {
      const page = await open('mcp', { theme });
      await page.waitForSelector('.mcp-tile small');
      const { ratio } = await contrast(page, '.mcp-tile small');
      ok(ratio >= 4.5, 'kontrast ' + ratio.toFixed(2));
    }],
  ]),
  ...[[900, 500], [1024, 640], [1280, 800], [1920, 1080], [390, 844]].map(size => [`Karta pytania mieści się ${size.join('x')}`, async open => {
    const phone = size[0] === 390;
    const page = await open(phone ? 'mobile' : 'decisions', { size });
    if (phone) await page.click('.channel:has-text("decyzje")');
    await page.waitForSelector('.card.question');
    await settle(page);
    const cut = await page.evaluate(() => {
      const card = document.querySelector('.card.question'), a = card.getBoundingClientRect(), b = card.closest('.messages').getBoundingClientRect();
      return !(a.width > 0 && a.left >= b.left && a.right <= b.right);
    });
    ok(!cut, 'karta jest ucięta');
  }]),
  byKeys('projekt', 'chat', '.channels .project'),
  byKeys('dodawanie plików', 'chat', '.composer .add'),
  byKeys('adresat', 'chat', '.composer .to'),
  byKeys('układ rozmów', 'chat', 'button.split:not([class*=side-])', { setup: async page => { await page.waitForSelector('.composer textarea'); await second(page); } }),
  byKeys('kanał', 'chat', 'main .channel-title'),
  byKeys('rola', 'chat', '.team h3 .dots-menu'),
  byKeys('agent', 'chat', '.member-row .dots-menu'),
  byKeys('agent', 'chat', '.member-row:last-child .dots-menu', { size: [900, 500] }),
  byKeys('dodawanie plików', 'chat', '.composer .add', { size: [900, 500] }),
  byKeys('notatka', 'ideas', '.note .more'),

  ['Zespół: sekcje zwijają się z klawiatury i zostają zwinięte, role nie', async open => {
    const page = await ready(open, 'chat', { size: [900, 500] });
    const toggles = page.locator('.team .section-toggle'), count = await toggles.count();
    ok(count >= 2, 'za mało zwijanych sekcji: ' + count);
    const members = await page.locator('.member-row').count();
    for (let i = 0; i < count; i++) {
      const toggle = toggles.nth(i), name = await toggle.innerText(), body = page.locator(`[id="${await toggle.getAttribute('aria-controls')}"]`);
      ok(await body.isVisible(), name + ': nie była rozwinięta');
      await toggle.focus();
      await press(page, 'Enter');
      ok(await toggle.getAttribute('aria-expanded') === 'false' && !(await body.isVisible()), name + ': nie zwinęła się');
    }
    ok(await page.evaluate(() => JSON.parse(localStorage.getItem('team-folded')).length) === count, 'wybór się nie zapisał');
    ok(members > 0 && await page.locator('.member-row:visible').count() === members, 'zniknęli agenci');
    await press(page, 'Space');
    ok(await toggles.last().getAttribute('aria-expanded') === 'true', 'spacja nie rozwinęła');
    ok(await page.evaluate(() => JSON.parse(localStorage.getItem('team-folded')).length) === count - 1, 'rozwinięcie się nie zapisało');
  }],
  ['Menu: Home, End, zawijanie, litera i spacja', async open => {
    const page = await ready(open, 'chat');
    await page.focus('.composer .to');
    await press(page, 'Space');
    const names = await page.locator('.menu button').allInnerTexts();
    await press(page, 'End');
    ok(await focused(page) === names.at(-1).trim(), 'End: ' + await focused(page));
    await press(page, 'ArrowDown');
    ok(await focused(page) === names[0].trim(), 'zawijanie w dół: ' + await focused(page));
    await press(page, 'ArrowUp');
    ok(await focused(page) === names.at(-1).trim(), 'zawijanie w górę: ' + await focused(page));
    await press(page, 'Home');
    ok(await focused(page) === names[0].trim(), 'Home: ' + await focused(page));
    const other = names.find(name => name.trim()[0] !== names[0].trim()[0]).trim();
    await press(page, other[0].toLowerCase());
    ok(await focused(page) === other, 'litera: ' + await focused(page));
    await press(page, 'Space');
    ok(!(await has(page, '.menu')), 'spacja nie wybrała pozycji');
    ok((await page.innerText('.composer .to')).includes(other), 'nie zmienił się adresat');
  }],
  ['Menu: Tab zamyka i idzie dalej', async open => {
    const page = await ready(open, 'chat');
    await page.focus('.composer .add');
    await press(page, 'Enter', 'Tab');
    ok(!(await has(page, '.menu')), 'menu zostało otwarte');
    ok(await inside(page, '.composer') && !(await inside(page, '.add')), 'fokus: ' + await focused(page));
  }],
  ['Menu agenta: podmenu, szukanie i zmiana modelu samą klawiaturą', async open => {
    const page = await ready(open, 'chat');
    await page.locator('.member-row .dots-menu').first().focus();
    await press(page, 'Enter', 'm');
    ok(await focused(page) === 'Model', 'litera m: ' + await focused(page));
    await press(page, 'ArrowRight');
    ok(await page.evaluate(() => document.activeElement.matches('.menu-search')), 'podmenu nie dostało fokusu');
    // the team panel is at the right edge, so this submenu opens on the left and the way back is to the right
    await press(page, 'ArrowRight');
    ok(await focused(page) === 'Model' && await page.locator('.menu').count() === 1, 'strzałka w prawo nie wróciła do menu');
    await press(page, 'Enter');
    ok(await inWindow(page, '.menu'), 'podmenu wychodzi poza okno');
    await page.keyboard.type('mój-model');
    await press(page, 'Enter');
    ok(await page.evaluate(() => window.preview.s && [...document.querySelectorAll('.member small')].some(x => x.textContent.includes('mój-model'))), 'model się nie zmienił');
    await press(page, 'Escape');
    ok(await inside(page, '.member-row .dots-menu'), 'fokus nie wrócił: ' + await focused(page));
  }],
  ...['klawiatura', 'mysz'].map(how => ['Menu agenta: podmenu po lewej otwiera strzałka w lewo, a zamyka w prawo, ' + how, async open => {
    const page = await ready(open, 'chat');
    const boxes = () => page.locator('.menu').evaluateAll(all => all.map(x => x.getBoundingClientRect().x));
    if (how === 'mysz') {
      await page.locator('.member').first().click({ button: 'right' });
      await page.click('.menu button:has-text("Rola")');
    } else {
      await page.locator('.member-row .dots-menu').first().focus();
      await press(page, 'Enter', 'r');
    }
    ok(await focused(page) === 'Rola', 'przygotowanie: ' + await focused(page));
    await press(page, 'ArrowLeft');
    const [menu, sub] = await boxes();
    ok(sub < menu, 'podmenu nie jest po lewej');
    ok(await page.evaluate(() => document.activeElement.closest('.menu.sub')), 'strzałka w lewo nie weszła do podmenu: ' + await focused(page));
    await press(page, 'ArrowLeft');
    ok(await page.evaluate(() => document.activeElement.closest('.menu.sub')), 'druga strzałka w lewo wyszła z podmenu');
    await press(page, 'ArrowRight');
    ok(await focused(page) === 'Rola' && (await boxes()).length === 1, 'strzałka w prawo nie wróciła: ' + await focused(page));
  }]),
  ['AWS Amplify: szukanie regionu po kraju, bez ogonków', async open => {
    const item = mcp.find(server => server.key === 'amplify').items.find(item => item.name === 'Lista regionów');
    const page = await open(item.id, { state: item });
    await page.waitForSelector('.menu-search');
    await settle(page);
    const options = () => page.locator('.menu [role=option]').allTextContents();
    const top = () => page.evaluate(() => document.querySelector('.menu').getBoundingClientRect().bottom - document.querySelector('.pick').getBoundingClientRect().top);
    ok((await options()).length === 20 && await page.locator('.menu img.flag').evaluateAll(all => all.length === 20 && all.every(x => x.naturalWidth)), 'brak regionów albo flag');
    ok(await inWindow(page, '.menu'), 'lista wychodzi poza okno');
    const before = await top();
    await page.keyboard.type('xyz');
    await settle(page);
    ok(!(await options()).length && await page.locator('.menu [role=status]').isVisible(), 'brak informacji o pustym wyniku');
    ok(before > 0 || await top() === before, 'lista odsunęła się od pola');
    await page.locator('.menu-search').fill('wlochy');
    await press(page, 'Enter');
    ok(await page.locator('.pick').first().textContent().then(text => text.includes('Milan')), 'Enter nie wybrał regionu');
    ok(await page.locator('.pick img.flag').count() === 1, 'pole nie pokazuje flagi');
  }],
  ['AWS Amplify: projekt bez repozytorium otwiera kartę GitHub albo GitLab, a po wysyłce prowadzi dalej', async open => {
    const item = mcp.find(server => server.key === 'amplify').items.find(item => item.name === 'Projekt bez repozytorium');
    for (const site of ['github', 'gitlab']) {
      const page = await open(item.id, { state: { ...item, replies: { ...item.replies, oauth_status: null } } });
      const card = page.locator('[data-card="amplify"]');
      await card.getByRole('button', { name: site, exact: false }).click();
      await page.waitForSelector(`[data-card="${site}"]`);
      ok(await card.count() === 1, 'karta AWS zniknęła');
      await page.evaluate(site => {
        window.preview.replies[site] = 'studio/pracownia';
        window.preview.ui.setState(all => {
          setTimeout(() => window.dispatchEvent(new CustomEvent('pushed', { detail: { site, folder: all.projects[all.current].config.folder } })));
          return all;
        });
      }, site);
      await card.getByRole('button', { name: 'Utwórz' }).waitFor();
      // GitHub: created here. GitLab: back from the AWS console, where the application has just been created
      if (site === 'github') continue;
      await card.getByRole('button', { name: 'Utwórz' }).click();
      await page.evaluate(() => {
        window.preview.replies.amplify_apps = [{ id: 'd1demo', name: 'Pracownia' }];
        window.dispatchEvent(new Event('focus'));
      });
      await card.locator('button:enabled', { hasText: 'Połącz' }).waitFor({ timeout: 5000 });
    }
  }],
  ['AWS Amplify: karta pamięta wybrany region', async open => {
    const item = mcp.find(server => server.key === 'amplify').items.find(item => item.name === 'Wybór aplikacji');
    const page = await open(item.id, { state: item });
    const card = page.locator('[data-card="amplify"]');
    await card.locator('.pick img.flag').waitFor();
    await card.getByRole('button', { name: 'Zamknij' }).click();
    await card.waitFor({ state: 'detached' });
    await page.locator('.composer textarea').fill('połącz AWS Amplify');
    await press(page, 'Enter');
    await card.locator('.pick', { hasText: 'Frankfurt' }).waitFor({ timeout: 5000 });
    await card.locator('.pick', { hasText: 'Wybierz aplikację' }).waitFor({ timeout: 5000 });
  }],
  ['Menu agenta: zmiana dostawcy nie gubi fokusu', async open => {
    const page = await ready(open, 'chat');
    // an agent named after its provider takes the name of the new one
    await page.evaluate(() => window.preview.ui.setState(all => ({ ...all, projects: all.projects.map((p, i) => i ? p : { ...p, config: { ...p.config, agents: p.config.agents.map(a => a.role === p.config.roles[0].name ? { ...a, name: window.preview.s.TITLES[a.tool] } : a) } }) })));
    await settle(page);
    const row = page.locator('.member-row .dots-menu').first();
    const before = await row.getAttribute('aria-label');
    await row.focus();
    await press(page, 'Enter', 'd');
    await press(page, 'ArrowRight');
    const other = page.locator('.menu').nth(1).locator('button[aria-checked=false]:not(:disabled)').first();
    await other.focus();
    await press(page, 'Enter', 'Escape');
    ok(await page.locator('.member-row .dots-menu').first().getAttribute('aria-label') !== before, 'dostawca się nie zmienił');
    ok(await inside(page, '.member-row'), 'fokus przepadł: ' + await focused(page));
  }],
  ['Menu: drugie kliknięcie w przycisk zamyka', async open => {
    const page = await ready(open, 'chat');
    for (const selector of ['.composer .add', '.member-row .dots-menu', '.channels .project']) {
      const button = page.locator(selector).first();
      await button.click();
      await page.waitForSelector('.menu');
      ok(await button.getAttribute('aria-expanded') === 'true', 'brak aria-expanded: ' + selector);
      await button.click();
      await settle(page);
      ok(!(await has(page, '.menu')), 'menu otworzyło się od nowa: ' + selector);
      ok(await button.getAttribute('aria-expanded') === 'false', 'aria-expanded zostało: ' + selector);
    }
  }],
  ['Menu: mysz podświetla jedną pozycję i otwiera podmenu', async open => {
    const page = await ready(open, 'chat');
    await page.locator('.member-row .dots-menu').first().click();
    await page.hover('.menu button:has-text("Rola")');
    await page.waitForFunction(() => document.querySelectorAll('.menu').length === 2);
    const sub = page.locator('.menu').nth(1);
    await sub.locator('button').nth(1).hover();
    await settle(page);
    ok(await page.locator('.menu').count() === 2, 'podmenu zniknęło pod kursorem');
    await page.hover('.menu button:has-text("Usuń z zespołu")');
    await settle(page);
    ok(await page.locator('.menu').count() === 1, 'podmenu zostało');
  }],
  ['Menu: długa lista mieści się w małym oknie i się przewija', async open => {
    const page = await ready(open, 'chat', { size: [900, 500] });
    await page.evaluate(() => window.preview.ui.setState(all => ({ ...all, projects: all.projects.map((p, i) => i ? p : { ...p, config: { ...p.config, agents: Array.from({ length: 30 }, (_, n) => ({ ...p.config.agents[0], name: 'Agent ' + n })) } }) })));
    await settle(page);
    await page.focus('.composer .to');
    await press(page, 'Enter', 'End');
    ok(await inWindow(page, '.menu'), 'menu wychodzi poza okno');
    const seen = await page.evaluate(() => { const a = document.activeElement.getBoundingClientRect(), b = document.activeElement.closest('.menu').getBoundingClientRect(); return document.activeElement.innerText.includes('29') && a.top >= b.top && a.bottom <= b.bottom; });
    ok(seen, 'ostatniej pozycji nie widać: ' + await focused(page));
  }],
  ['Menu agenta dotykiem', async open => {
    const page = await open('mobile', { size: [390, 844] });
    await page.click('.channel');
    await page.click('.members');
    const box = await page.locator('.member-row .dots-menu').first().boundingBox();
    ok(box.width >= 44 && box.height >= 44, `cel ma ${box.width}x${box.height}`);
    await page.locator('.member-row .dots-menu').first().click();
    await page.click('.menu button:has-text("Model")');
    await settle(page);
    ok(await has(page, '.menu .menu-search') && await inWindow(page, '.menu'), 'podmenu się nie mieści');
  }],
  ['Przycisk opcji agenta: nazwa, rozmiar, bez przesuwania listy', async open => {
    const page = await ready(open, 'chat', { size: [900, 500] });
    const rows = await page.evaluate(() => [...document.querySelectorAll('.member-row')].map(row => {
      const button = row.querySelector('.dots-menu'), box = button.getBoundingClientRect(), text = row.querySelector('.who').getBoundingClientRect();
      return { name: row.querySelector('b').textContent, label: button.getAttribute('aria-label'), w: box.width, h: box.height, seen: getComputedStyle(button).opacity === '1', free: text.right <= box.left };
    }));
    ok(rows.length > 1, 'brak agentów');
    for (const row of rows) ok(row.label.includes(row.name) && row.w >= 24 && row.h >= 24 && row.seen && row.free, JSON.stringify(row));
    const boxes = () => page.evaluate(() => JSON.stringify([...document.querySelectorAll('.member-row, .who, .member-row .dots-menu')].map(x => x.getBoundingClientRect())));
    const before = await boxes();
    await page.hover('.member-row');
    await settle(page);
    ok(await boxes() === before, 'lista przesuwa się po najechaniu');
  }],
  ['Agent: przycisk i prawy przycisk myszy dają te same opcje', async open => {
    const page = await ready(open, 'chat');
    await page.locator('.member-row .dots-menu').first().click();
    const one = await page.locator('.menu button').allInnerTexts();
    await page.keyboard.press('Escape');
    await page.locator('.member').first().click({ button: 'right' });
    ok(JSON.stringify(await page.locator('.menu button').allInnerTexts()) === JSON.stringify(one), 'opcje się różnią');
  }],
  layer('menu agenta', click('.member-row .dots-menu'), '.menu'),
  layer('podmenu agenta', async page => { await page.click('.member-row .dots-menu'); await page.hover('.menu button:has-text("Rola")'); await page.waitForFunction(() => document.querySelectorAll('.menu').length === 2); }, '.menu'),

  ...[undefined, [900, 500]].flatMap(size => [
    modal('ustawienia', 'busy', async page => { await page.focus('.gear:not(.phone)'); await page.keyboard.press('Enter'); }, '.prefs', { size, back: 'Ustawienia' }),
    modal('role', 'busy', start(() => window.preview.ui.setRole({ name: '', instructions: '' })), '.prefs.roles', { size }),
    modal('MCP', 'busy', start(() => window.preview.ui.setRole('mcp')), '.prefs.roles', { size }),
    modal('konfiguracja', 'busy', start(() => window.preview.ui.setRole('start')), '.start', { size }),
    modal('nowy projekt', 'busy', async page => { await page.focus('.server.add'); await page.keyboard.press('Enter'); }, '.add-project', { size }),
  ]),
  modal('konta agentów', 'busy', start(() => window.preview.ui.setSettings('opencode')), '.prefs'),
  ['Okno: przytrzymany Escape zamyka jedną warstwę i nie zatrzymuje agenta', async open => {
    const page = await ready(open, 'busy');
    await page.evaluate(() => window.preview.ui.setAdding(true));
    await page.click('.option:nth-of-type(2)');
    await page.click('.pick-field');
    await page.waitForSelector('.menu');
    for (let i = 0; i < 5; i++) await page.keyboard.down('Escape');
    await page.keyboard.up('Escape');
    await settle(page);
    ok(!(await has(page, '.menu')) && await has(page, '.add-project'), 'przytrzymany Escape zamknął też okno');
    ok(await works(page), 'Escape zatrzymał agenta');
  }],
  ['Okno: lista w oknie działa z klawiatury', async open => {
    const page = await open('add');
    await page.click('.option:nth-of-type(2)');
    await page.waitForSelector('.pick-field');
    const field = page.locator('.pick-field').first();
    await field.focus();
    await press(page, 'Enter');
    ok(await page.evaluate(() => document.activeElement.matches('.menu [role=option][aria-selected=true]')), 'fokus nie jest na wybranej pozycji: ' + await focused(page));
    ok(await field.getAttribute('aria-haspopup') === 'listbox', 'pole nie zapowiada listy');
    await press(page, 'ArrowDown', 'Escape');
    ok(!(await has(page, '.menu')) && await field.evaluate(element => element === document.activeElement), 'fokus nie wrócił do pola');
    ok(await has(page, '.add-project'), 'okno się zamknęło');
  }],
  ['Okno: otwarcie listy nie przesuwa okna', async open => {
    const page = await open('add', { size: [1920, 1080] });
    await page.click('.option:nth-of-type(2)');
    await page.waitForSelector('.pick-field');
    await settle(page);
    const top = () => page.locator('.add-project').evaluate(element => element.getBoundingClientRect().top);
    const before = await top();
    await page.click('.pick-field');
    await page.waitForSelector('.menu');
    await settle(page);
    ok(await top() === before, `okno przeskoczyło z ${before} na ${await top()} px`);
  }],
  ['Okno: lista stoi przy swoim polu', async open => {
    const page = await open('add', { size: [900, 500] });
    await page.click('.option:nth-of-type(2)');
    await page.waitForSelector('.pick-field');
    await settle(page);
    for (const field of await page.locator('.pick-field:not(:disabled)').all()) {
      await field.click();
      await settle(page);
      const a = await field.boundingBox(), b = await page.locator('.menu').boundingBox();
      ok(Math.max(b.y - a.y - a.height, a.y - b.y - b.height) < 16 && await inWindow(page, '.menu'), 'lista odjechała od pola: ' + await field.getAttribute('aria-label'));
      await press(page, 'Escape');
    }
  }],
  ['Okno: powiadomienie o aktualizacji działa przy otwartym oknie', async open => {
    const page = await ready(open, 'chat', { state: { replies: { update_check: { current: '0.1.0', latest: '0.2.0', news: ['Nowość'] } } } });
    await page.waitForSelector('.toasts');
    await page.evaluate(() => window.preview.ui.setSettings('general'));
    await settle(page);
    ok(await page.evaluate(() => !document.querySelector('.toasts').closest('[inert]') && !!document.querySelector('.server').closest('[inert]')), 'powiadomienie jest zablokowane albo pasek projektów nie');
    await page.click('.toasts .x');
    await settle(page);
    ok(!(await has(page, '.toasts')) && await has(page, '.prefs'), 'powiadomienie się nie zamknęło albo zamknęło okno');
  }],
  ['Menu agenta: Shift+F10 i przytrzymany Enter', async open => {
    const page = await ready(open, 'chat');
    await page.locator('.member').first().focus();
    await press(page, 'Shift+F10');
    ok(await inside(page, '.menu'), 'Shift+F10 nie otworzył menu');
    await press(page, 'Escape');
    ok(await inside(page, '.member'), 'fokus nie wrócił: ' + await focused(page));
    await page.locator('.member-row .dots-menu').first().focus();
    for (let i = 0; i < 4; i++) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await settle(page);
    ok(await has(page, '.menu'), 'przytrzymany Enter wybrał pozycję');
  }],
  ['Okno: klik i kółko nie działają na tło', async open => {
    const page = await ready(open, 'busy');
    await page.evaluate(() => window.preview.ui.setSettings('general'));
    await settle(page);
    const before = await page.evaluate(() => document.querySelector('.messages').scrollTop);
    await page.mouse.move(10, 400);
    await page.mouse.wheel(0, -600);
    await settle(page);
    ok(await page.evaluate(() => document.querySelector('.messages').scrollTop) === before, 'tło się przewinęło');
    ok(await page.evaluate(() => { document.querySelector('.composer textarea').focus(); return !document.activeElement.matches('.composer textarea'); }), 'pole w tle przyjęło fokus');
  }],
  ['Okno: powiększenie 200% w najmniejszym oknie, wszystkie przyciski osiągalne', async open => {
    for (const [what, value, buttons] of [['setAdding', true, '.add-project button'], ['setRole', { name: '', instructions: '' }, '.prefs.roles .buttons button'], ['setRole', 'start', '.start .buttons button']]) {
      const page = await open('chat', { size: [450, 250] });
      await page.evaluate(([what, value]) => window.preview.ui[what](value), [what, value]);
      await settle(page);
      for (const button of await page.locator(buttons).all()) {
        await button.focus();
        ok(await button.evaluate(element => { const box = element.getBoundingClientRect(); return element === document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('button'); }), 'nie da się dojść do: ' + await button.innerText());
      }
    }
  }],
  ['Ustawienia: Escape zamyka najpierw listę języków', async open => {
    const page = await ready(open, 'busy');
    await page.evaluate(() => window.preview.ui.setSettings('general'));
    await page.click('.lang-select summary');
    await press(page, 'Escape');
    ok(!(await has(page, '.lang-select[open]')) && await has(page, '.prefs'), 'Escape zamknął ustawienia');
    ok(await inside(page, '.lang-select'), 'fokus przepadł');
    await press(page, 'Escape');
    ok(!(await has(page, '.prefs')) && await works(page), 'drugi Escape ma zamknąć ustawienia, a agent pracować');
  }],
  ['Konta agentów: przełączanie i wylogowanie z klawiatury', async open => {
    const page = await open('opencode', { state: { replies: { agent_account_use: null, agent_account_remove: null } } });
    const radio = page.locator('.logins input[type=radio]');
    await radio.first().waitFor();
    ok(await radio.count() === 2, 'mają być dwa konta');
    await radio.first().focus();
    await press(page, 'ArrowDown');
    ok(await called(page, 'agent_account_use') === 1, 'konto się nie przełączyło');
    ok(await inside(page, '.prefs') || await focused(page) === 'body', 'fokus uciekł z okna: ' + await focused(page));
    await press(page, 'Tab');
    ok(await inside(page, '.prefs'), 'Tab wyszedł z okna: ' + await focused(page));
    await page.locator('.logins button.act').first().focus();
    await press(page, 'Enter');
    ok(await called(page, 'agent_account_remove') === 1, 'wylogowanie nie poszło');
  }],

  ['Rola: bez zmian zamyka się bez pytania', async open => {
    for (const [name, go] of Object.entries(leave)) {
      const page = await role(open);
      const text = await page.inputValue(TEXT);
      await page.fill(TEXT, text + ' x');
      await page.fill(TEXT, text);
      await go(page);
      await settle(page);
      ok(!(await has(page, ASK)) && !(await has(page, TEXT)), name + ': okno zostało albo zapytało');
      ok(await inside(page, '.team .dots-menu'), name + ': fokus nie wrócił: ' + await focused(page));
    }
  }],
  ...Object.entries(leave).map(([name, go]) => ['Rola: niezapisane zmiany, ' + name, async open => {
    const page = await role(open);
    await page.fill(TEXT, 'Nowa instrukcja');
    for (let round = 0; round < 3; round++) {
      await page.focus(TEXT);
      await go(page);
      await settle(page);
      ok(await has(page, ASK) && await has(page, TEXT), 'nie zapytało');
      ok(await focused(page) === 'Kontynuuj edycję', 'fokus nie jest na bezpiecznej akcji: ' + await focused(page));
      await press(page, 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab');
      ok(await inside(page, ASK), 'Tab wyszedł z pytania');
      await press(page, round === 1 ? 'Enter' : 'Escape');
      ok(!(await has(page, ASK)) && await page.inputValue(TEXT) === 'Nowa instrukcja', 'treść przepadła');
      ok(await inside(page, '.prefs.roles'), 'fokus nie wrócił do edycji: ' + await focused(page));
    }
    await go(page);
    await settle(page);
    await page.click('dialog[open] .destroy');
    await settle(page);
    ok(!(await has(page, TEXT)) && !(await has(page, ASK)), 'okno zostało');
    ok(await called(page, 'save') === 0 && await works(page), 'odrzucenie coś zapisało albo zatrzymało agenta');
  }]),
  ['Rola: przejście do innej roli i strony zachowuje tekst', async open => {
    const page = await role(open);
    await page.fill(TEXT, 'Nowa instrukcja');
    await page.locator('.prefs.roles nav button').nth(1).click();
    ok(await page.inputValue(TEXT) !== 'Nowa instrukcja', 'rola się nie zmieniła');
    await page.click('.prefs.roles nav button:text-is("MCP▾")').catch(() => page.locator('.prefs.roles nav button', { hasText: 'MCP' }).first().click());
    await page.locator('.prefs.roles nav button').first().click();
    ok(await page.inputValue(TEXT) === 'Nowa instrukcja', 'tekst przepadł');
  }],
  ['Rola: przytrzymany Escape nie gubi zmian', async open => {
    const page = await role(open);
    await page.fill(TEXT, 'Nowa instrukcja');
    for (let i = 0; i < 6; i++) await page.keyboard.down('Escape');
    await page.keyboard.up('Escape');
    await settle(page);
    ok(await has(page, ASK) && await page.inputValue(TEXT) === 'Nowa instrukcja', 'pytanie mignęło albo treść przepadła');
    ok(await works(page), 'Escape zatrzymał agenta');
  }],
  ['Rola: podłączanie usługi pyta o niezapisane zmiany', async open => {
    const page = await role(open);
    await page.fill(TEXT, 'Nowa instrukcja');
    await page.locator('.prefs.roles nav button', { hasText: 'MCP' }).first().click();
    await page.click('#mcp-more .mcp-tile[role=button]');
    await settle(page);
    ok(await has(page, ASK), 'karta usługi zamknęła okno bez pytania');
  }],
  ['Rola: nieudany zapis zostawia formularz', async open => {
    const page = await role(open, { state: { replies: { save: { $fail: 'Dysk jest pełny' } } } });
    await page.fill(TEXT, 'Nowa instrukcja');
    await page.click('.prefs.roles .primary');
    await settle(page);
    ok(await has(page, TEXT) && await page.inputValue(TEXT) === 'Nowa instrukcja', 'formularz się zamknął');
    ok((await page.innerText('.prefs.roles .error')).includes('Dysk jest pełny'), 'brak opisu błędu');
  }],
  ['Rola: zapis zamyka okno i zostaje', async open => {
    const page = await role(open);
    await page.fill(TEXT, 'Nowa instrukcja');
    await page.click('.prefs.roles .primary');
    await settle(page);
    ok(!(await has(page, TEXT)) && await called(page, 'save') > 0, 'nie zapisało albo okno zostało');
    await press(page, 'Enter');
    await page.click('.menu button:has-text("Edytuj rolę")');
    ok(await page.inputValue(TEXT) === 'Nowa instrukcja', 'zmiana przepadła');
  }],
  ['Przerwana praca: wznowienie u tego samego agenta', async open => {
    const post = { ...LIMIT_POST, text: 'Leon: Błąd procesu', retry: { from: 'Ty', to: 'Leon', text: 'Sprawdź projekt', mine: true, resumed: true, left: 0 } };
    const page = await ready(open, 'chat', { state: { posts: [post] } });
    await page.locator('.limit-actions button:has-text("Wznów")').press('Enter');
    await settle(page);
    ok(!(await has(page, '.limit-actions')) && !(await page.innerText('.messages')).includes('Przekazuję zadanie'), 'nie wznowiono zadania u tego samego agenta');
  }],
  ['Przerwana praca: kroki, wznowienie i przekazanie z klawiatury', async open => {
    const post = { ...LIMIT_POST, text: 'Leon: Program nie podał przyczyny. (kod wyjścia 1)', steps: ['Sprawdzenie plików'], retry: { from: 'Ty', to: 'Leon', text: 'Sprawdź projekt', mine: true, resumed: true, left: 0 } };
    const page = await ready(open, 'chat', { state: { posts: [post] } });
    await page.locator('.message').filter({ hasText: 'Program nie podał' }).locator('.steps summary').press('Enter');
    ok((await page.innerText('.messages')).includes('Sprawdzenie plików'), 'brak historii');
    ok((await page.innerText('.limit-actions')).includes('Wznów'), 'brak wznowienia');
    await page.locator('.limit-actions button:has-text("Maja")').press('Enter');
    await settle(page);
    ok((await page.innerText('.messages')).includes('Przekazuję zadanie') && !(await has(page, '.limit-actions')), 'zadanie nie zostało przekazane');
  }],
  ...['plum', 'dark', 'gray', 'light'].map(theme => ['Darmowy ChatGPT: karta wyjaśnia brak obrazów, motyw ' + theme, async open => {
    const post = { author: 'Leon', tool: 'codex', color: '#c27c0e', time: '10:29', text: 'Nie mam w tej sesji dostępnego narzędzia `image_gen`.' };
    const page = await ready(open, 'chat', { theme, size: [900, 500], state: { posts: [post], replies: { account: { loggedIn: true, models: [], plan: 'free' } } } });
    await page.waitForSelector('.limit-notice');
    ok((await page.innerText('.limit-notice')).includes('Masz darmowy plan ChatGPT'), 'brak wyjaśnienia');
    for (const part of ['b', '.supabase-info span', '.retry']) {
      const { ratio } = await contrast(page, '.limit-notice ' + part);
      ok(ratio >= 4.5, `kontrast ${part}: ${ratio.toFixed(2)}`);
    }
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/free-${theme}.png` });
    await page.focus('.limit-notice .retry');
    await press(page, 'Enter');
    ok(await page.evaluate(() => window.preview.calls.includes('open_url')), 'przycisk nie otwiera ChatGPT');
  }]),
  ['Limit: karta mówi, czyj i do kiedy, a przycisk przekazuje zadanie', async open => {
    const page = await ready(open, 'chat', { state: { posts: [LIMIT_POST] } });
    const card = await page.innerText('.limit-notice');
    ok(card.includes('Leon') && card.includes('03:02') && !card.includes('Upgrade to Pro'), 'karta: ' + card);
    await page.click('.limit-notice summary');
    ok((await page.innerText('.limit-notice')).includes('Upgrade to Pro'), 'brak pełnego komunikatu');
    await page.click('.limit-actions button:has-text("Maja")');
    await settle(page);
    ok((await page.innerText('.messages')).includes('Przekazuję zadanie') && !(await has(page, '.limit-actions')), 'zadanie nie zostało przekazane');
  }],
  ['Usuwanie: agent wraca po „Cofnij”, samą klawiaturą', async open => {
    const page = await ready(open, 'chat');
    const before = await team(page);
    await page.locator('.member-row .dots-menu').first().focus();
    await press(page, 'Enter', 'End', 'Enter');
    ok((await team(page)).length === before.length - 1, 'agent nie zniknął');
    ok(await focused(page) === 'Cofnij', 'fokus: ' + await focused(page));
    await press(page, 'Enter');
    ok(JSON.stringify(await team(page)) === JSON.stringify(before), 'zespół nie wrócił: ' + await team(page));
    ok(!(await has(page, UNDO)) && await focused(page) !== 'body', 'fokus przepadł');
  }],
  ['Usuwanie: Escape na „Cofnij” zamyka tylko powiadomienie', async open => {
    const page = await ready(open, 'busy');
    await page.evaluate(() => window.preview.ui.setState(all => ({ ...all, projects: all.projects.map((p, i) => i ? p : { ...p, channel: 'ideas' }) })));
    await remove(page, '.note .more', 'Usuń');
    ok(await focused(page) === 'Cofnij', 'fokus: ' + await focused(page));
    await press(page, 'Escape');
    ok(!(await has(page, UNDO)) && await works(page), 'powiadomienie zostało albo agent stanął');
  }],
  ['Usuwanie: pracującego agenta tylko za zgodą', async open => {
    const page = await ready(open, 'busy');
    const before = await team(page);
    const menu = page.locator('.member-row', { hasText: 'Leon' }).locator('.dots-menu');
    await menu.click();
    await page.click('.menu button:has-text("Usuń z zespołu")');
    await settle(page);
    ok(await has(page, ASK) && await focused(page) === 'Anuluj', 'nie zapytało: ' + await focused(page));
    await press(page, 'Escape');
    ok(!(await has(page, ASK)) && (await team(page)).length === before.length && await works(page), 'Escape usunął agenta albo go zatrzymał');
    await menu.click();
    await page.click('.menu button:has-text("Usuń z zespołu")');
    await page.click(ASK + ' .destroy');
    await settle(page);
    ok((await team(page)).length === before.length - 1 && !(await has(page, UNDO)), 'agent został');
  }],
  ['Usuwanie: wpis wraca na swoje miejsce', async open => {
    const page = await ready(open, 'chat');
    await page.evaluate(() => window.preview.ui.setState(all => ({ ...all, projects: all.projects.map((p, i) => i ? p : { ...p, channel: 'ideas' }) })));
    await page.waitForSelector('.note');
    const notes = () => page.locator('.note').allInnerTexts();
    const before = await notes();
    ok(before.length > 1, 'przygotowanie: za mało wpisów');
    await remove(page, '.note .more', 'Usuń');
    await remove(page, '.note .more', 'Usuń');
    ok((await notes()).length === before.length - 2 && await page.locator(UNDO).count() === 2, 'mają być dwa cofnięcia');
    await page.locator(UNDO + ' .back-again').last().click();
    await page.locator(UNDO + ' .back-again').last().click();
    ok(JSON.stringify(await notes()) === JSON.stringify(before), 'wpisy nie wróciły po kolei');
  }],
  ['Usuwanie: rola i rozmowa tylko za zgodą', async open => {
    const page = await ready(open, 'chat', { state: { replies: { chat_remove: null } } });
    const roles = () => page.locator('.team .dots-menu').count();
    const count = await roles();
    await remove(page, '.team .dots-menu', 'Usuń rolę');
    ok(await has(page, ASK) && await focused(page) === 'Anuluj', 'rola: nie zapytało');
    await press(page, 'Enter');
    ok(await roles() === count && !(await has(page, ASK)), 'rola: Anuluj usunął');
    ok(await inside(page, '.team .dots-menu'), 'fokus nie wrócił: ' + await focused(page));
    await remove(page, '.team .dots-menu', 'Usuń rolę');
    await page.click(ASK + ' .destroy');
    await settle(page);
    ok(await roles() < count, 'rola została');
    await second(page);
    await page.click('.channels .channel[aria-expanded]');
    ok(await page.locator('.project-chats .erase').count() === 1, 'główną rozmowę da się usunąć');
    const erase = async () => {
      await page.click('[aria-label="Usuń rozmowę: Druga"]');
      await settle(page);
    };
    await erase();
    ok(await has(page, ASK) && await called(page, 'chat_remove') === 0, 'rozmowa: nie zapytało');
    await press(page, 'Escape');
    ok(await called(page, 'chat_remove') === 0, 'rozmowa: Escape usunął');
    await erase();
    await page.click(ASK + ' .destroy');
    await settle(page);
    ok(await called(page, 'chat_remove') === 1, 'rozmowa została');
    ok(await page.locator('.project-chats .erase').count() === 0, 'rozmowa została na liście');
  }],
  ['Rozmowy: tworzenie i usuwanie widać od razu, a nieudane usunięcie cofa się', async open => {
    const page = await ready(open, 'chat', { state: { replies: { chat_open: { $wait: true }, chat_remove: { $wait: true } } } });
    await second(page);
    await page.click('.channels .channel[aria-expanded]');
    const names = async () => (await page.locator('.pane .chat-name').allInnerTexts()).join(', ');
    const erase = async () => {
      await page.locator('.project-chat .channel', { hasText: 'Druga' }).click();
      await page.click('[aria-label="Usuń rozmowę: Druga"]');
      await page.click(ASK + ' .destroy');
      await settle(page);
    };
    await page.click('.new-chat');
    ok((await page.innerText('.new-chat')).includes('Tworzę'), 'nie widać, że rozmowa powstaje');
    await page.evaluate(() => { window.preview.replies.chat_remove = { $fail: 'Ma niescaloną pracę' }; });
    await erase();
    ok(await page.locator('.project-chat').count() === 2 && (await page.innerText('.pane .messages')).includes('Ma niescaloną pracę'), 'rozmowa nie wróciła albo nie widać powodu');
    await page.evaluate(() => { window.preview.replies.chat_remove = { $wait: true }; });
    await erase();
    ok(await page.locator('.project-chat').count() === 1 && await names() === 'Pierwsza', 'usuwana rozmowa nadal na ekranie: ' + await names());
  }],
  ['Usuwanie: „Cofnij” samo znika i czeka pod kursorem', async open => {
    const page = await ready(open, 'chat');
    await remove(page, '.member-row .dots-menu', 'Usuń z zespołu');
    const end = () => page.evaluate(selector => document.querySelector(selector + ' > i').getAnimations().forEach(x => x.finish()), UNDO);
    await page.hover(UNDO);
    ok(await page.evaluate(selector => getComputedStyle(document.querySelector(selector + ' > i')).animationPlayState, UNDO) === 'paused', 'czas biegnie pod kursorem');
    await page.mouse.move(5, 5);
    await end();
    await settle(page);
    ok(!(await has(page, UNDO)), 'powiadomienie zostało');
  }],
  ['Kroki: zdania agenta widać bez rozwijania', async open => {
    const steps = ['Czyta: a.ts', '\nMam zgodę na push. Sprawdzam `main`.', 'github: list_branches', 'Uruchamia: git status'];
    const page = await ready(open, 'chat', { state: { posts: [{ author: 'Leon', text: 'Gotowe.', time: '10:29', color: '#e59a5b', took: 5, steps }] } });
    const shown = await page.innerText('.messages');
    ok(shown.includes('Mam zgodę na push. Sprawdzam main.') && !shown.includes('list_branches'), 'zdanie schowane albo kroki rozwinięte');
    ok(shown.includes('Kroki: 1') && shown.includes('Kroki: 2'), 'zła liczba kroków');
    await page.context().close();
    const busy = await ready(open, 'busy');
    ok((await busy.innerText('.pending')).includes('Licznik jest osobno, więc połączę go z filtrami.'), 'zdanie schowane w trakcie pracy');
    ok(!(await busy.innerText('.active-steps')).includes('Licznik'), 'zdanie zostało krokiem');
  }],
  shipCard('niewysłany commit', git([], 1), true),
  shipCard('zmieniony plik', git(['src/App.tsx']), true),
  shipCard('błąd gita nie chowa karty', { $fail: 'git' }, true),
  shipCard('wszystko już wysłane', git([]), false),
  shipCard('same pliki pomocnicze Supabase', git(['supabase/.temp/cli-latest']), false),
  shipCard('strona dalej czeka na wdrożenie', git([]), true, { replies: { cloudflare: { config: true, url: null } } }),
  ['Gotowe do wysłania: push poza kartą chowa ją po powrocie do okna', async open => {
    const page = await shipping(open, git([], 1));
    ok((await page.innerText('.messages')).includes(SHIP), 'przygotowanie: brak karty');
    await page.evaluate(sent => { window.preview.replies.repo_status = sent; window.dispatchEvent(new Event('focus')); }, git([]));
    await settle(page);
    ok(!(await page.innerText('.messages')).includes(SHIP), 'karta została');
  }],
];
