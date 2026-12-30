import { build } from 'vite';
import { flows } from './preview/flows.mjs';
import { mcp } from './preview/mcp.mjs';
import { readFileSync, writeFileSync } from 'node:fs';

// Only the isolated preview gets a fixture at the point where App restores its projects.
const { output } = await build({
  configFile: false,
  publicDir: false,
  define: { __REMOTE__: 'null', __REVISION__: '""' },
  plugins: [{
    name: 'preview-scenes',
    enforce: 'pre',
    transform(code, id) {
      if (!id.endsWith('/src/App.tsx')) return;
      const start = 'setState({ projects: first, current: 0 });';
      if (!code.includes(start)) throw Error('Sprawdź inicjalizację projektów w App.tsx');
      // `s` gives the scenes the app's own colours and texts instead of copies
      return code.replace(start, `window.preview.start(first, {
        setState, setRole, setSettings, setAdding, setPhone, card, mailAsked
      });`) + '\nwindow.preview.s = s;';
    },
  }],
  build: {
    write: false, assetsInlineLimit: () => true, cssCodeSplit: false,
    rolldownOptions: { input: 'src/main.tsx', output: { codeSplitting: false } },
  },
});
const scripts = output.filter(file => file.type === 'chunk');
if (scripts.length !== 1) throw Error('Podgląd wymaga pojedynczego skryptu');
const css = output.find(file => file.fileName.endsWith('.css')).source;
const read = file => readFileSync('docs/preview/' + file, 'utf8');
export const frame = `<!doctype html><html lang="pl"><meta charset="utf-8"><title>Koordo</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'">
<style>${css}</style><body><div id="root"></div>
<script>const scene = __SCENE__;\n${read('playback.js')}\n${read('states.js')}\n${read('fixtures.js')}</script>
<script type="module">${scripts[0].code.replaceAll('</script','<\\/script')}</script></body></html>`;
export { mcp };
writeFileSync('docs/frontend-map.html', read('gallery.html')
  .replace('__FLOWS__', () => JSON.stringify(flows).replaceAll('<', '\\u003c'))
  .replace('__MCP__', () => JSON.stringify(mcp).replaceAll('<', '\\u003c'))
  .replace('__FRAME__', () => JSON.stringify(frame).replaceAll('<', '\\u003c')));
console.log('Gotowe: docs/frontend-map.html');
