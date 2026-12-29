// The sandbox has no storage or backend. Reopening a scene resets every change.
const store = new Map(Object.entries({
  lang: 'pl', 'koordo.theme': scene.theme, 'koordo.reports': 'off', seenVersion: '0.1.0',
}));
Object.defineProperty(window, 'localStorage', { value: {
  getItem: key => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: key => store.delete(key),
}});
Object.defineProperty(window, 'sessionStorage', { value: localStorage });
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
const post = (author,text,time,color) => ({ author, text, time, color });
const posts = [
  post('Ty','@Maja Zaplanuj widok portfolio dla naszej pracowni.','10:24','#fff'),
  post('Maja','Proponuję **siatkę projektów** z dużymi zdjęciami. Nad nią damy filtry kategorii, a na telefonie przejdziemy do jednej kolumny.','10:25','#bc9aff'),
  post('Ty','@Leon Dodaj filtry i pokaż liczbę projektów w każdej kategorii.','10:28','#fff'),
];
const success = post('Leon','Filtry są gotowe. Po wybraniu kategorii licznik i lista projektów aktualizują się razem.\n\nSprawdziłem również obsługę klawiaturą i widok mobilny.','10:30','#5bcdb6');
const work = { run: 42, started: Date.now()-12000, steps: ['Czytam Portfolio.tsx', 'Aktualizuję filtry', 'Sprawdzam układ mobilny'] };
function sample(p) {
  if (scene.flow) return Object.assign(p, { posts:[], notes:[], selected:'Leon' });
  Object.assign(p, { posts: [...posts], notes, selected: 'Leon' });
  if (['ideas','build','decisions'].includes(id)) p.channel = id;
  if (id === 'busy' || id === 'queue' || state.busy) {
    p.chats.Leon = work;
    if (id === 'queue') {
      p.queue.push({ from:'Ty', to:'Leon', text:'Dodaj przycisk resetowania.', left:2 });
      p.posts.push(post('Ty','@Leon Dodaj przycisk resetowania.','10:29','#fff'));
    }
  } else if (id === 'error') {
    p.posts.push(post('koordo','Leon: Przerwano połączenie z agentem.','10:29','#da3e44'));
  } else {
    p.posts.push(success);
  }
  if (id === 'review') p.asking = { from:'Leon', to:'Nina', text:'Sprawdź filtry', left:2,
    job:{ task:'Filtry', author:'Leon', left:2, round:1, marks:'✓ TypeScript  ✓ Testy', checks:['Testy'] } };
  return p;
}
window.preview = {
  start(first, ui) {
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
const account = { loggedIn:true, models:agents.map(a => ({ id:a.model, label:a.model, efforts:['medium'] })) };
async function invoke(cmd, args = {}) {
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
      setTimeout(() => { emit('text','Gotowe. To przykładowa odpowiedź w podglądzie.'); emit('done'); }, 3600);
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
    case 'usage': return ['','','',''];
    case 'update_check': return { current:'0.1.0', news:[] };
    case 'plugin:app|version': return '0.1.0';
    case 'project_memory': return { ideas:null, progress:null, decisions:null, status:null, agents:null };
    case 'cloudflare': return { config:false, url:null };
    case 'repo_status': return { cli:true, account:'studio', repo:'studio/portfolio', files:['src/Portfolio.tsx','src/styles.css'], skipped:0, blocked:[], unpushed:0, ownEmail:true };
    case 'supabase_connect': connections.add('supabase'); return linked;
    case 'supabase_status': return { projects:[linked], account:'studio', linked:mailStep >= 0 || connections.has('supabase') ? linked : null };
    case 'supabase_linked': return { prepared:mailStep >= 0, linked:mailStep >= 0 || connections.has('supabase') ? linked : null };
    case 'smtp_status': return { project:'Pracownia', host:sender ? 'smtp.resend.com' : null, sender, localSite:false };
    case 'resend_status': case 'stripe_status': case 'magic_status': case 'neon_status': {
      const service = cmd.split('_')[0];
      const active = connections.has(service) || (service === 'resend' && connected);
      return { connected:active, loggedIn:active || (!playback && service === 'resend'), prepared:false };
    }
    case 'oauth_connect': case 'oauth_login_wait':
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
    case 'gcloud_select': google.project = args.project; return;
    case 'mcp_servers': return google.project ? [{ name:'gcloud', target:'gcloud', cloud_project:google.project }] : [];
    case 'commits': case 'server_status': case 'cli_versions': case 'project_skills':
    case 'missing_programs': case 'outdated_programs': case 'shared_folders':
    case 'cloud_env_names': case 'cloud_secret_names': case 'host_secret_names':
    case 'project_updates': case 'project_stack': case 'opencode_providers': return [];
    default: return cmd.endsWith('_status') ? { connected:false, prepared:false, loggedIn:false } : null;
  }
}
if (id === 'mobile') {
  const shared = { current:0, projects:[sample({ config, channel:'general', chats:{}, queue:[] })] };
  window.fetch = async (path,options) => {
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
