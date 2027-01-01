// Brings the real card or MCP tile to the state described in mcp.mjs, then checks that the app still shows it.
async function showState({ card, page, tile, on, steps = [], see, can = [], not, has }) {
  const root = () => document.querySelector(page ? '.mcp-page' : '[data-card="' + card + '"]');
  const until = async (find, what) => {
    for (let n = 0; n < 100; n++) {
      const value = find();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('Nie znaleziono: ' + what);
  };
  const button = text => [...(root()?.querySelectorAll('button') || []), ...document.querySelectorAll('.menu button, dialog[open] button')]
    .find(el => !el.disabled && el.textContent.trim() === text);
  let problem = '';
  try {
    for (const step of steps) {
      if (typeof step === 'string') (await until(() => button(step), step)).click();
      else if (step.press) (await until(() => root()?.querySelector(step.press) ?? document.querySelector(step.press.startsWith('dialog') ? step.press : 'none'), step.press)).click();
      else {
        const input = await until(() => root()?.querySelector('input[aria-label="' + step.fill + '"]'), step.fill);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, step.value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
    for (const text of [see].flat()) await until(() => root()?.textContent.includes(text), text);
    for (const text of can) await until(() => button(text), 'przycisk ' + text);
    if (has) await until(() => root()?.querySelector(has), has);
    if (not && root().textContent.includes(not)) throw Error('Nie powinno być: ' + not);
    if (tile) {
      const box = await until(() => [...root().querySelectorAll('.mcp-tile')].find(el => el.querySelector('b')?.textContent === tile || el.querySelector('.text b')?.textContent === tile), tile);
      const toggle = box.querySelector('input');
      if (toggle?.checked !== on) throw Error('Inny stan przełącznika: ' + tile);
      box.scrollIntoView({ block: 'center' });
      box.style.cssText += ';outline:3px solid #a993fd;outline-offset:4px;border-radius:12px';
    } else if (card) root().scrollIntoView({ block: 'nearest' });
  } catch (error) {
    problem = error.message;
  }
  window.preview.problem = problem;
  parent.postMessage({ type: 'state', id: scene.id, problem }, '*');
}
