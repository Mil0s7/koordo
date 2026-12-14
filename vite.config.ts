import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // the site's build talks to the computer through Supabase (public address and key), every other build does not
  define: { __REMOTE__: mode === 'site' ? readFileSync('remote.json', 'utf8') : 'null' },
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/target/**', '**/koordo.json', '**/historia.json*'] } },
}));
