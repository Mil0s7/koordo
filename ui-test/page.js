// Runs inside the real Koordo window (feature `ui-test`); run.mjs reads the reports.
(async () => {
  const errors = [];
  addEventListener('error', (e) => errors.push(`${e.message} ${e.error?.stack ?? ''}`));
  addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));
  const say = (text) => window.__TAURI_INTERNALS__.invoke('ui_report', { text });
  const until = async (what, find, seconds = 60) => {
    for (let i = 0; i < seconds * 5; i++) {
      const found = await find();
      if (found) return found;
      await new Promise((done) => setTimeout(done, 200));
    }
    throw Error(`${what} | ${errors.join(' ')} | ${document.body.innerText.slice(0, 1500)}`);
  };
  try {
    const { projects } = await window.__TAURI_INTERNALS__.invoke('load', { lang: 'en' });
    const folder = projects[0].folder;
    const status = async () => (await window.__TAURI_INTERNALS__.invoke('server_status', { folders: [folder] }))[0];
    (await until('no start button', () => document.querySelector('.mcp.repo button.run'))).click();
    await until('the site did not start', async () => (await status()).url);
    await say('RUNNING');
    (await until('no stop button', () => document.querySelector('.mcp.repo button.run.stop'))).click();
    await until('the site did not stop', async () => !(await status()).running);
    await say('STOPPED');
    const count = () => document.querySelectorAll('nav.rail .server:not(.add)').length;
    const before = count();
    for (const kind of ['dragenter', 'drop', 'dragleave']) addEventListener(kind, (e) => void say(`${kind} ${[...e.dataTransfer.types]} files ${e.dataTransfer.files.length}`), true);
    addEventListener('pagehide', () => void say('the page went away'));
    await say('DROP');
    // Linux gets a real drag from run.mjs
    if (navigator.userAgent.includes('Mac')) {
      const data = new DataTransfer();
      data.items.add(new File(['x'], 'x'));
      document.querySelector('nav.rail').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
    } else if (navigator.userAgent.includes('Windows')) {
      // WebView2 reads the path only from really dropped files, so here just the part after that
      await window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'folder-dropped', payload: folder.replace(/site$/, 'dropped') });
    }
    await until('the dropped folder did not become a project', () => count() > before, 30);
    await say('DONE');
  } catch (e) {
    await say(`FAIL ${e}`);
  }
})();
