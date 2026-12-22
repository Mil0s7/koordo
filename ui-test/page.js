// Runs inside the real Koordo window (feature `ui-test`); run.mjs reads the reports.
(async () => {
  const say = (text) => window.__TAURI_INTERNALS__.invoke('ui_report', { text });
  const until = async (what, find, seconds = 60) => {
    for (let i = 0; i < seconds * 5; i++) {
      const found = await find();
      if (found) return found;
      await new Promise((done) => setTimeout(done, 200));
    }
    throw Error(`${what} | ${document.body.innerText.slice(0, 1500)}`);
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
    // Windows takes the path from real dropped files only, so there is nothing to simulate
    if (!navigator.userAgent.includes('Windows')) {
      const rail = document.querySelector('nav.rail');
      const count = () => rail.querySelectorAll('.server:not(.add)').length;
      const before = count();
      await say('DROP');
      if (navigator.userAgent.includes('Mac')) {
        const data = new DataTransfer();
        data.items.add(new File(['x'], 'x'));
        rail.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
      }
      await until('the dropped folder did not become a project', () => count() > before, 30);
    }
    await say('DONE');
  } catch (e) {
    await say(`FAIL ${e}`);
  }
})();
