// Keyboard and regression tests, run by check.mjs. Each test gets `open(scene, options)` and works on the real components.
const has = (page, selector) => page.evaluate(selector => !!document.querySelector(selector), selector);
const works = page => has(page, '.pending');
const settle = page => page.waitForTimeout(250);
const ok = (value, message) => { if (!value) throw Error(message); };
const ready = async (open, ...scene) => { const page = await open(...scene); await page.waitForSelector('.composer textarea'); await settle(page); return page; };
const draft = '.composer textarea';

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
const picture = { author: 'Maja', color: '#c27c0e', time: '10:29', text: 'Obraz', images: ['C:/Demo/obrazy/1-x.png'] };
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

export const tests = [
  layer('menu adresata', click('.composer .to'), '.menu'),
  layer('menu plus', click('.composer .add'), '.menu'),
  layer('menu wiadomości', click('.message .text', { button: 'right' }), '.menu'),
  layer('menu kanału', click('main .header button:has-text("ogólny")'), '.menu'),
  layer('menu układu', click('button.split:not([class*=side-])'), '.menu'),
  layer('menu zespołu', click('.team .dots-menu'), '.menu'),
  layer('ustawienia, fokus w polu wiadomości', windowed(() => window.preview.ui.setSettings('general')), '.prefs'),
  layer('okno MCP, fokus w polu wiadomości', windowed(() => window.preview.ui.setRole('mcp')), '.prefs'),
  layer('konfiguracja, fokus w polu wiadomości', windowed(() => window.preview.ui.setRole('start')), '.prefs'),
  layer('nowy projekt, fokus w polu wiadomości', windowed(() => window.preview.ui.setAdding(true)), '.add-project'),
  layer('karta telefonu, fokus w polu wiadomości', windowed(() => window.preview.ui.setPhone(84)), '.pop'),
  layer('powiększony obraz', click('.shot'), 'dialog.full[open]', { posts: [picture], replies: { read_image: [137, 80, 78, 71] } }),
  layer('czyszczenie czatu', page => page.evaluate(() => { const button = document.querySelector('.wipe'); button.disabled = false; button.click(); }), 'dialog[open]'),
  layer('lista wzmianek', async page => { await page.click(draft); await page.keyboard.type('@'); }, '.mention-list'),
  ['Escape: menu w oknie nowego projektu zamyka tylko menu', async open => {
    const page = await open('add');
    await page.click('.option');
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
];
