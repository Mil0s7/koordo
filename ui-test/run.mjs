// Starts the real app in an empty folder and clicks through it: runs a project, stops it, drops a folder.
// npm run build && cargo build --manifest-path src-tauri/Cargo.toml --features ui-test && node ui-test/run.mjs
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const PORT = 43117;
const home = mkdtempSync(join(tmpdir(), 'koordo-ui-'));
const [site, dropped] = ['site', 'dropped'].map((name) => join(home, name));
[site, dropped].forEach((dir) => mkdirSync(dir));
writeFileSync(join(site, 'package.json'), '{"scripts":{"dev":"node server.js"}}');
writeFileSync(join(site, 'server.js'), `require('http').createServer((q, r) => r.end('ok')).listen(${PORT}, '127.0.0.1', () => console.log('http://localhost:${PORT}'))`);
writeFileSync(join(home, 'koordo.json'), JSON.stringify({ projekty: [{ folder: site, role: [], agenci: [], mcp: [] }] }));

const open = () => new Promise((done) => {
  const socket = connect(PORT, '127.0.0.1', () => done(true) || socket.destroy()).on('error', () => done(false));
});
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

if (process.platform === 'darwin') {
  // what Finder leaves for the app during a drag
  execFileSync('osascript', ['-l', 'JavaScript', '-e', `ObjC.import('AppKit'); const b = $.NSPasteboard.pasteboardWithName('Apple CFPasteboard drag'); b.clearContents; b.setStringForType($.NSURL.fileURLWithPath(${JSON.stringify(dropped)}).absoluteString, 'public.file-url')`]);
}

async function drag() {
  // without a window manager X11 does not tell a drag which window is under the pointer
  const manager = spawn('openbox', { stdio: 'inherit' });
  const source = spawn('python3', ['-c', `
import gi, sys, pathlib
gi.require_version('Gtk', '3.0')
from gi.repository import Gtk, Gdk
w = Gtk.Window(type=Gtk.WindowType.POPUP)
b = Gtk.EventBox(); w.add(b); w.set_default_size(100, 100); w.move(1400, 100)
b.drag_source_set(Gdk.ModifierType.BUTTON1_MASK, [], Gdk.DragAction.COPY)
b.drag_source_add_uri_targets()
b.connect('drag-data-get', lambda w, c, d, i, t: d.set_uris([pathlib.Path(sys.argv[1]).as_uri()]))
w.show_all(); Gtk.main()`, dropped], { stdio: 'inherit' });
  const mouse = async (...args) => { execFileSync('xdotool', args.map(String)); await pause(100); };
  await pause(3000);
  await mouse('search', '--name', '^Koordo$', 'windowmove', 0, 0);
  await mouse('mousemove', 1450, 150);
  await mouse('mousedown', 1);
  for (let i = 1; i <= 20; i++) await mouse('mousemove', 1450 - 71 * i, 150 + 15 * i);
  await pause(1000);
  await mouse('mousemove', 32, 452);
  await mouse('mouseup', 1);
  await pause(3000);
  if (process.env.SHOT) execFileSync('import', ['-window', 'root', process.env.SHOT]);
  source.kill();
  manager.kill();
}

const program = resolve(fileURLToPath(new URL('../src-tauri/target/debug', import.meta.url)), process.platform === 'win32' ? 'koordo.exe' : 'koordo');
const app = spawn(program, { cwd: home, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(home, 'webview') } });
const timer = setTimeout(() => { problems.push('No answer from the window within 2 minutes'); app.kill(); }, 120_000);
const problems = [];
let done = false;
for await (const line of createInterface({ input: app.stdout })) {
  console.log(line);
  if (line === 'UI RUNNING' && !(await open())) problems.push('The site does not answer');
  if (line === 'UI STOPPED') {
    for (let i = 0; i < 20 && (await open()); i++) await pause(250);
    if (await open()) problems.push('The site still answers after it was stopped');
  }
  if (line === 'UI DROP' && process.platform === 'linux') await drag();
  if (line === 'UI DONE') done = true;
}
clearTimeout(timer);
if (!done) problems.push('The window did not finish the test');
problems.forEach((problem) => console.error(`FAILED: ${problem}`));
process.exit(problems.length ? 1 : 0);
