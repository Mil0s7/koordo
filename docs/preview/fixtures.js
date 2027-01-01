// The sandbox has no storage or backend. Reopening a scene resets every change.
const store = new Map(Object.entries({
  lang: scene.lang || 'pl', 'koordo.theme': scene.theme, 'koordo.reports': 'off', seenVersion: '0.1.0',
}));
Object.defineProperty(window, 'localStorage', { value: {
  getItem: key => store.get(key) ?? null,
  // like the real ones, these return nothing: React would run a returned value as a cleanup
  setItem: (key, value) => { store.set(key, String(value)); },
  removeItem: key => { store.delete(key); },
}});
Object.defineProperty(window, 'sessionStorage', { value: localStorage });
// A signed-in account: `supabase` maps the end of an address to its answer. Nothing leaves the preview.
if (scene.state?.supabase) {
  const user = { id:'11111111-1111-4111-8111-111111111111', aud:'authenticated', email:'studio@example.com', app_metadata:{}, user_metadata:{}, created_at:'2026-01-01T00:00:00Z' };
  store.set('sb-demo-auth-token', JSON.stringify({ access_token:'demo', refresh_token:'demo', token_type:'bearer', expires_in:360000, expires_at:Math.floor(Date.now()/1000)+360000, user }));
  // the live channel stays silent: a real socket would only fail offline
  window.WebSocket = class extends EventTarget { readyState = 0; send() {} close() {} };
  window.fetch = async address => {
    const name = new URL(address.url ?? address).pathname.split('/').pop();
    window.preview.calls.push('supabase:' + name);
    return new Response(JSON.stringify(scene.state.supabase[name] ?? null), { headers:{ 'content-type':'application/json' } });
  };
}
const id = scene.id;
const state = scene.state || {};
const replies = { ...state.replies };
const connections = new Set();
const playback = scene.flow && playFlow(scene.flow);
const mailStep = ['mail','domain','dns','sender','sent'].indexOf(id === 'cloudflare' ? 'dns' : id);
const folder = 'C:/Demo/Pracownia';
const roles = ['Koordynator', 'Programista', 'Recenzent'].map(name => ({ name, instructions: '' }));
const agents = [['Maja','claude','sonnet'], ['Leon','codex','gpt-5'], ['Nina','qwen','qwen']]
  .map(([name,tool,model],i) => ({ name, tool, model, effort: 'medium', role: roles[i].name }));
const config = { folder, roles, agents, mcp: state.mcp || [] };
const projects = id === 'empty' ? [] : [config, { ...config, folder: 'C:/Demo/Atlas' }];
const notes = [
  ['idea','Porównanie dwóch wersji projektu obok siebie.'],
  ['idea','Podgląd palety kolorów w karcie projektu.'],
  ['task','Dodaj filtrowanie projektów po kategorii.'],
  ['task','Sprawdź widok portfolio na telefonie.'],
  ['decision','Jak otwieramy szczegóły projektu?', ['Panel boczny', 'Osobna strona']],
].map(([kind,text,options],i) => ({ id: String(i+1), kind, text, options, by: 'Maja' }));
// colour and logo come from the app, as in a real conversation
const post = (author,text,time,color) => {
  const { agentColor, ME, RED } = window.preview.s;
  const tool = agents.find(a => a.name === author)?.tool;
  return { author, text, time, color: color ?? (author === ME ? '#fff' : author === 'koordo' ? RED : agentColor(config, author)), ...(tool && { tool }) };
};
const posts = () => [
  post('Ty','@Maja Zaplanuj widok portfolio dla naszej pracowni.','10:24'),
  post('Maja','Proponuję **siatkę projektów** z dużymi zdjęciami. Nad nią damy filtry kategorii, a na telefonie przejdziemy do jednej kolumny.','10:25'),
  post('Ty','@Leon Dodaj filtry i pokaż liczbę projektów w każdej kategorii.','10:28'),
];
const success = () => post('Leon','Filtry są gotowe. Po wybraniu kategorii licznik i lista projektów aktualizują się razem.\n\nSprawdziłem również obsługę klawiaturą i widok mobilny.','10:30');
const work = { run: 42, started: Date.now()-12000, steps: ['Czytam Portfolio.tsx', '\nLicznik jest osobno, więc połączę go z `filtrami`.', 'Aktualizuję filtry', 'Sprawdzam układ mobilny'] };
function sample(p) {
  if (scene.flow) return Object.assign(p, { posts:[], notes:[], selected:'Leon' });
  Object.assign(p, { posts: [...posts(), ...(state.posts || [])], notes: state.notes || notes, selected: 'Leon' });
  if (['ideas','build','decisions'].includes(id)) p.channel = id;
  if (id === 'busy' || id === 'queue' || state.busy) {
    p.chats.Leon = work;
    if (id === 'queue') {
      p.queue.push({ from:'Ty', to:'Leon', text:'Dodaj przycisk resetowania.', left:2 });
      p.posts.push(post('Ty','@Leon Dodaj przycisk resetowania.','10:29'));
    }
  } else if (id === 'error') {
    p.posts.push(post('koordo','Leon: Przerwano połączenie z agentem.','10:29'));
  } else {
    p.posts.push(id === 'game' ? { ...post('Leon', 'Oświetlenie jest gotowe.', '10:30'), took: 12000 } : success());
  }
  if (id === 'review') p.asking = { from:'Leon', to:'Nina', text:'Sprawdź filtry', left:2,
    job:{ task:'Filtry', author:'Leon', left:2, round:1, marks:'✓ TypeScript  ✓ Testy', checks:['Testy'] } };
  return p;
}
window.preview = {
  calls: [], // every command the app asked for
  replies, // a test can change an answer while the app is open
  unanswered: [], // commands this file does not know; the check fails on them
  start(first, ui) {
    this.ui = ui;
    if (first.length) sample(first[0]);
    ui.setState({ projects:first, current:0 });
    if (['workflow','mcp','start'].includes(id)) ui.setRole(id);
    if (state.page) ui.setRole('mcp');
    if (state.card) ui.card(folder, state.card, true);
    if (state.see) showState(state);
    if (['general','account','opencode'].includes(id)) ui.setSettings(id);
    if (id === 'add') ui.setAdding(true);
    if (id === 'phone') ui.setPhone(84);
    if (mailStep >= 0) {
      ui.mailAsked.add(folder);
      ui.card(folder, 'supabase', true);
      if (mailStep >= 2) {
        const observer = new MutationObserver(() => {
          const pick = [...document.querySelectorAll('[data-card] button')]
            .find(button => button.textContent.includes(domain.name));
          if (pick) {
            observer.disconnect();
            setTimeout(() => pick.click(), 250);
          }
        });
        observer.observe(document.body, { childList:true, subtree:true });
      }
    }
  }
};

const linked = { id:'demo', name:'Pracownia' };
const domain = { name:'pracownia.example', id:'demo', verified:mailStep >= 3,
  cloudflare:id === 'cloudflare', link:id === 'cloudflare' ? 'https://example.com/demo' : null,
  records:[{ kind:'TXT', name:'send', value:'demo', priority:null }] };
let connected = mailStep >= 1, sender = null, serial = 0;
const social = { github:{ enabled:false, clientId:null }, google:{ enabled:false, clientId:null }, gitlab:{ enabled:false, clientId:null }, discord:{ enabled:false, clientId:null } };
const callbacks = new Map(), events = new Map();
const google = { node:true, installed:id !== 'gcloud', projects:['studio-demo','portfolio-demo'] };
const soon = hours => new Date(Date.now()+hours*3600e3).toISOString();
const account = { loggedIn:true, models:agents.map(a => ({ id:a.model, label:a.model, efforts:['medium'] })) };
async function invoke(cmd, args = {}) {
  window.preview.calls.push(cmd);
  const given = replies[cmd];
  if (given?.$wait) return new Promise(() => {});
  if (given?.$fail) throw given.$fail;
  const value = cmd in replies ? structuredClone(given) : await answer(cmd, args);
  Object.assign(replies, state.after?.[cmd]);
  return value;
}
async function answer(cmd, args) {
  switch (cmd) {
    case 'plugin:event|listen': events.set(args.event, args.handler); return args.handler;
    case 'plugin:event|unlisten': events.delete(args.event); return;
    case 'send': {
      const emit = (kind,data) => callbacks.get(events.get('agent'))?.({ payload:{ run:args.run, kind, data } });
      if (playback?.send(emit)) return;
      setTimeout(() => emit('activity','Czytam pliki projektu'), 250);
      setTimeout(() => emit('activity','Sprawdzam układ'), 1500);
      setTimeout(() => { emit('text', state.answer ?? 'Gotowe. To przykładowa odpowiedź w podglądzie.'); emit('done'); }, 3600);
      return;
    }
    case 'load': return { projects };
    case 'stop': playback?.stop(); return;
    case 'verify': return { files:[], checks:[] };
    case 'git_prepare': return true;
    case 'first_team': return [config,false];
    case 'pick_folder': return 'C:/Demo/Nowy';
    case 'default_roles': return roles;
    case 'account': return account;
    case 'agent_accounts': return args.tool === 'claude'
      ? { max:3, logins:[{ slot:1, email:'studio@example.com', active:true }, { slot:2, email:null, active:false }] }
      : { max:1, logins:[{ slot:1, email:null, active:true }] };
    case 'usage': return [
      JSON.stringify({ five_hour:{ utilization:42, resets_at:soon(2) }, seven_day:{ utilization:81, resets_at:soon(70) } }),
      JSON.stringify({ payload:{ rate_limits:{ primary:{ window_minutes:300, used_percent:17, resets_at:Date.parse(soon(3))/1000 }, secondary:{ window_minutes:10080, used_percent:96, resets_at:Date.parse(soon(50))/1000 } } } }),
      '',
      JSON.stringify({ command:{ data:{ groups:[['Gemini Models',0.26,1],['Claude and GPT models',0.99,0.98]].map(([name,week,hours]) => ({ name, buckets:[
        { window:'weekly', remaining_fraction:week, reset_time:soon(144) }, { window:'5h', remaining_fraction:hours, reset_time:soon(4) },
      ] })) } } }),
    ];
    case 'spending': return { prices:true, rows:Array.from({ length:28 }, (_,i) => ({
      hour:soon(-24*Math.floor(i/2)).slice(0,13), tool:i%2 ? 'codex' : 'claude', model:i%2 ? 'gpt-5' : 'sonnet',
      input:40000+i*3000, output:9000+i*700, read:210000+i*9000, write:i%2 ? 0 : 12000, cost:(i*7%5+1)*(i%2 ? 0.11 : 0.23),
    })) };
    case 'update_check': return { current:'0.1.0', news:[] };
    case 'plugin:app|version': return '0.1.0';
    case 'project_memory': return { ideas:null, progress:null, decisions:null, status:null, agents:null };
    case 'cloudflare': return { config:false, url:null };
    case 'repo_status': return { cli:true, account:'studio', repo:'studio/portfolio', files:['src/Portfolio.tsx','src/styles.css'], skipped:0, blocked:[], unpushed:0, ownEmail:true };
    case 'supabase_connect': connections.add('supabase'); return linked;
    case 'supabase_status': return { projects:[linked], account:'studio', linked:mailStep >= 0 || connections.has('supabase') ? linked : null };
    case 'supabase_linked': return { prepared:mailStep >= 0, linked:mailStep >= 0 || connections.has('supabase') ? linked : null };
    case 'smtp_status': return { project:'Pracownia', host:sender ? 'smtp.resend.com' : null, sender, localSite:false };
    case 'resend_status': case 'stripe_status': case 'magic_status': case 'neon_status': case 'meshy_status': case 'forgegui_status': case 'higgsfield_status': {
      const service = cmd.split('_')[0];
      const active = connections.has(service) || (service === 'resend' && connected);
      return { connected:active, loggedIn:active || (!playback && service === 'resend'), prepared:false };
    }
    case 'project_image': return args.path === 'public/kot.png' ? [...atob('iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwAQMAAACbhe5cAAAAA1BMVEUAAACnej3aAAAAE0lEQVR42mP8zwABTAyjjCHAAAAAHwFfK6Xn5QAAAABJRU5ErkJggg==')].map(c => c.charCodeAt(0)) : null;
    case 'meshy_balance': return { credits:91, downloads:0 };
    case 'forgegui_key': connections.add('forgegui'); return;
    case 'oauth_connect': case 'oauth_login_wait': case 'key_revoke': case 'key_gone':
      await playback?.login(args.service);
      connections.add(args.service);
      return;
    case 'oauth_disconnect': connections.delete(args.service); return;
    case 'smtp_domains': return [domain];
    case 'smtp_domain_add': domain.name = args.name; return domain;
    case 'smtp_domain_verify': domain.verified = true; return;
    case 'smtp_domain':
      if (id === 'sent') setTimeout(() => document.querySelector('.mail-go[title]')?.click(), 950);
      return { ...domain };
    case 'smtp_enable': sender = args.sender; return;
    case 'social_status': return { project:'Pracownia', callback:'https://demo.supabase.co/auth/v1/callback', site:'https://pracownia.example', googleProject:null, ...social };
    case 'social_github': social.github = { enabled:true, clientId:'Iv23demo' }; return;
    case 'social_google': social.google = { enabled:true, clientId:'12-demo.apps.googleusercontent.com' }; return 'client_secret_12-demo.json';
    case 'social_enable': social[args.provider] = { enabled:true, clientId:args.client }; return;
    case 'install_plan': return args.program === 'gcloud' ? 'winget install --id Google.CloudSDK -e --silent' : null;
    case 'install_program':
      if (args.program === 'gcloud') {
        await new Promise(resolve => setTimeout(resolve, 2100));
        google.installed = true;
      }
      return;
    case 'gcloud_status':
      if (args.login) google.account = 'studio@example.com';
      return { ...google };
    case 'amplify_status': return { installed:true, uv:true, loggedIn:false, connected:false, account:null, link:null };
    case 'gcloud_select': google.project = args.project; return;
    // these two come with Koordo, so a real project always has them
    case 'mcp_servers': return [
      { name:'context7', target:'https://mcp.context7.com/mcp', builtin:true },
      { name:'browser', target:'npx -y @playwright/mcp@latest --isolated', builtin:true },
      ...(google.project ? [{ name:'gcloud', target:'gcloud', cloud_project:google.project }] : []),
    ];
    case 'commits': case 'server_status': case 'cli_versions': case 'project_skills':
    case 'missing_programs': case 'outdated_programs': case 'shared_folders':
    case 'cloud_env_names': case 'cloud_secret_names': case 'host_secret_names':
    case 'github_runs': case 'sentry_issues': case 'opencode_providers': return [];
    case 'project_stack': return [
      { category:'Framework', name:'React', version:'19.2.0', package:'react' },
      { category:'Język', name:'TypeScript', version:'5.9.3', package:'typescript' },
    ];
    case 'project_updates': return [{ name:'React', latest:'19.3.1' }];
    // the empty answers below are what the Rust side gives for a fresh project (docs/preview/check.mjs verifies the names)
    case 'cloud_status': return { config:false, turnstile:false, loggedIn:false, email:null, authType:null, url:null, connect:null };
    case 'netlify_status': return { loggedIn:false, account:null };
    case 'firebase_status': return { loggedIn:false, connected:false, account:null, project:null };
    case 'firebase_projects': return [];
    case 'firebase_create': return { id:'nowy-projekt-1a2b3', name:args.name };
    case 'firebase_setup': return { app:null, database:null, rules:true };
    case 'firebase_login': case 'firebase_select': case 'firebase_prepare': return null;
    case 'railway_status': return { installed:true, loggedIn:false };
    case 'sentry_status': return { loggedIn:false, project:null, error:null, readOnly:false, loginMethods:[] };
    case 'roblox_status': return { supported:true, installed:false, ready:false, running:false, account:null };
    case 'roblox_assets': return { path:args.folder + '/assets', exists:false, games:[] };
    case 'blender_status': case 'comfyui_status': return { installed:false, ready:false };
    case 'oauth_login_start': return 'https://example.com/login';
    case 'vercel_logged_in': case 'reports_ready': case 'netlify_auto': case 'cloud_fetching': return false;
    case 'plugin:window|is_focused': return true;
    case 'sentry_trace': return '';
    case 'chat_branch': return 'main';
    case 'work_log': return { lines:[], next:args.from };
    case 'process_resources': return { cpu_ms:100, rss_mb:48 };
    case 'reports_allow': return null;
    case 'github': case 'gitlab': case 'vercel': case 'netlify': case 'railway': case 'sentry': case 'vercel_site': case 'vercel_refresh':
    case 'load_history': case 'project_icon': case 'task_branch': case 'task_start': case 'merge_preview': case 'lan_current': case 'remote_config': case 'magic_email': return null;
    // nothing leaves the preview: these only confirm that the app asked
    case 'set_theme': case 'card_close': case 'oauth_migrate': case 'save': case 'save_history': case 'trace': case 'open_url': case 'oauth_login_cancel':
    case 'sign_in_reopen': case 'social_cancel': case 'supabase_login_cancel': case 'vercel_connect': case 'netlify_connect': case 'roblox_open': case 'opencode_close': return null;
    default:
      window.preview.unanswered.push(cmd);
      throw 'Podgląd nie zna polecenia ' + cmd;
  }
}
if (id === 'mobile') {
  let shared;
  window.fetch = async (path,options) => {
    shared ??= { current:0, projects:[sample({ config, channel:'general', chats:{}, queue:[] })] };
    const body = JSON.parse(options.body || '{}');
    const data = path === '/state' ? { state:shared, servers:[], accounts:{}, lang:'pl', user:'Studio' }
      : { value: body.cmd ? await invoke(body.cmd,body.args) : null };
    return new Response(JSON.stringify(data));
  };
} else {
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label:'main' }, currentWebview: { label:'main' } },
    invoke, transformCallback(fn) { callbacks.set(++serial,fn); return serial; },
    unregisterCallback(key) { callbacks.delete(key); },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
}
