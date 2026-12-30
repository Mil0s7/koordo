import react from '@vitejs/plugin-react';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// testers run Koordo from git, so the version number alone does not say which code they have
const revision = () => {
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; }
};

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // the site's build talks to the computer through Supabase (public address and key), every other build does not
  define: { __REMOTE__: mode === 'site' ? readFileSync('remote.json', 'utf8') : 'null', __REVISION__: JSON.stringify(revision()) },
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/target/**', '**/koordo.json', '**/historia.json*'] } },
}));
