// Every MCP server and every state of its card. The real components render them; only the Tauri replies are given here.
// `see`: text (or texts) that must appear on the card; title and detail of a row read as one text. `can`: buttons that must be ready to click.
// `not`: text that must be absent. `has`: selector that must match. `npm run frontend:check` tests every state.
const wait = { $wait: true };
const fail = message => ({ $fail: message });
const folder = 'C:/Demo/Pracownia';
const url = 'https://pracownia.example';
const denied = 'Anulowano logowanie w przeglądarce.';
const log = 'npm run build\nerror TS2322: Type "string" is not assignable to type "number".';
const npx = (...args) => ['npx', '-y', ...args].join(' ');
// „Wymień klucz” stoi na karcie i w oknie z pytaniem, więc klika się je dwa razy
const replace = ['Wymień klucz', { press: 'dialog[open] .buttons button:last-child' }];
const agentWorks = 'Agent pracuje. Wymień klucz, gdy skończy.';
const keys = (ready, login) => [
  state('Wymiana klucza: unieważnianie', 'Unieważniam…', { has: working, linked: true, replies: { ...ready, key_revoke: wait }, steps: replace }),
  state('Wymiana klucza: odmowa', agentWorks, { can: ['Wymień klucz'], linked: true, replies: { ...ready, key_revoke: fail(agentWorks) }, steps: replace }),
  state('Wymiana klucza: ponowne logowanie', browserLogin, { linked: true, replies: { ...ready, [login]: wait }, steps: replace }),
  state('Wymiana klucza: gotowe', 'Wymieniony dziś o', { can: ['Wymień klucz'], linked: true, replies: ready, steps: replace }),
  state('Wymiana klucza: stary jeszcze wygasa', 'Stary może jeszcze chwilę działać', { linked: true, replies: { ...ready, key_revoke: 0 }, steps: replace }),
];
const keyPage = ready => [
  state('Wymiana klucza: strona usługi', 'Usuń stary klucz w przeglądarce', { can: ['Anuluj', 'Usunięty'], linked: true, replies: ready, steps: replace }),
  state('Wymiana klucza: stary nadal działa', 'Stary klucz nadal działa', { can: ['Usunięty'], linked: true, replies: { ...ready, key_gone: fail('Stary klucz nadal działa.') }, steps: [...replace, 'Usunięty'] }),
];
const working = 'button.action[aria-busy="true"]:disabled';
const browserLogin = 'Dokończ logowanie w przeglądarce';
const offline = 'Brak połączenia z internetem.';

const state = (name, see, more = {}) => ({ name, see, ...more });
const signIn = more => state('Logowanie', 'KontoNie zalogowano', { can: ['Zaloguj'], ...more });
const broken = (name, more) => state(name, ['KontoNie udało się sprawdzić konta', offline], { can: ['Ponów'], ...more });
const secrets = (host, more) => state('Brakujące sekrety', `Sekrety z .envBrakuje w ${host}: STRIPE_SECRET_KEY`, { can: ['Wyślij'], linked: true, ...more });

/** `server`: entry of the MCP window. `base`: replies shared by all states. `after`: replies that change once a command succeeds. */
function service({ key, title, card, server, tile = title, base = {}, after = {}, states = [], extra = [], found = false }) {
  const list = states.map(s => ({
    ...s, card,
    replies: { ...base, ...(s.linked && server ? { mcp_servers: [server] } : {}), ...s.replies },
    after: { ...after, ...s.after },
  }));
  const always = server.builtin || server.auto;
  const page = (name, servers, on, mcp = []) => ({ name, see: tile, page: true, tile, on, mcp, replies: { ...base, mcp_servers: servers } });
  const pages = [
    ...(server.builtin || server.own ? [] : [page('Okno MCP: do podłączenia', [])]),
    page('Okno MCP: włączony', [server], true, always ? [] : [server.name]),
    page('Okno MCP: wyłączony', [server], false, always ? [`!${server.name}`] : []),
    ...(found ? [page('Okno MCP: znaleziony w Cursorze', [{ ...server, auto: false, editor: false, found: 'Cursor' }], false)] : []),
  ];
  return { key, title, items: [...list, ...extra, ...pages].map((s, i) => ({ id: `${key}:${i}`, ...s })) };
}

/** Signing in to Higgsfield does not give agents access: every use costs credits, so it has its own switch. */
const higgsfield = () => oauth('higgsfield', 'Higgsfield', 'https://mcp.higgsfield.ai/mcp', [], false);

/** ForgeGUI does not accept Koordo's sign-in, so its card takes a key instead. */
function forgegui() {
  const on = { connected: true, loggedIn: true }, off = { connected: false, loggedIn: true };
  const server = { name: 'forgegui', target: 'https://forgegui.com/mcp', auto: true };
  const joined = { forgegui_status: on, mcp_servers: [server] };
  const key = [{ fill: 'Klucz ForgeGUI', value: 'demo' }, 'Połącz'], refused = 'ForgeGUI odrzuciło ten klucz.';
  return service({
    key: 'forgegui', title: 'ForgeGUI', card: 'forgegui', server,
    base: { forgegui_status: { connected: false, loggedIn: false } },
    after: { forgegui_key: joined, oauth_connect: joined, oauth_disconnect: { forgegui_status: off, mcp_servers: [] } },
    states: [
      state('Sprawdzanie logowania', 'Sprawdzam logowanie', { replies: { forgegui_status: wait } }),
      state('Klucz', ['Wklej klucz z ForgeGUI', 'generation:write'], { can: ['Otwórz ForgeGUI'] }),
      state('Sprawdzanie klucza', 'Sprawdzam klucz', { replies: { forgegui_key: wait }, steps: key }),
      state('Odrzucony klucz', refused, { replies: { forgegui_key: fail(refused) }, steps: key }),
      state('Klucz przyjęty', 'Dostęp agentówForgeGUI MCP', { steps: key }),
      state('Zapisany klucz', 'Użyj tego', { replies: { forgegui_status: off } }),
      state('Połączono, MCP włączone', 'Dostęp agentówForgeGUI MCP', { not: 'MCP: wyłączone', linked: true, replies: { forgegui_status: on } }),
      state('Zmiana klucza', 'Wklej klucz z ForgeGUI', { can: ['Wstecz'], linked: true, replies: { forgegui_status: on }, steps: ['Inny klucz'] }),
      state('Połączono, MCP wyłączone', 'ForgeGUI MCP: wyłączone', { linked: true, replies: { forgegui_status: on }, mcp: ['!forgegui'] }),
      broken('Błąd wczytywania', { replies: { forgegui_status: fail(offline) } }),
    ],
  });
}

function oauth(key, title, address, more = [], auto = true) {
  const status = `${key}_status`;
  const on = { connected: true, loggedIn: true }, off = { connected: false, loggedIn: true };
  const server = { name: key, target: address, auto };
  const access = auto ? {} : { mcp: [key], can: ['Wyłącz'] };
  const joined = { [status]: on, mcp_servers: [server] };
  return service({
    key, title, card: key, server,
    base: { [status]: { connected: false, loggedIn: false } },
    after: { oauth_login_wait: joined, oauth_connect: joined, oauth_disconnect: { [status]: off, mcp_servers: [] } },
    states: [
      state('Sprawdzanie logowania', 'Sprawdzam logowanie', { replies: { [status]: wait } }),
      signIn(),
      state('Czekanie na przeglądarkę', browserLogin, { can: ['Otwórz ponownie'], replies: { oauth_login_wait: wait }, steps: ['Zaloguj'] }),
      state('Błąd logowania', denied, { replies: { oauth_login_wait: fail(denied) }, steps: ['Zaloguj'] }),
      state('Wybór konta', 'Użyj tego', { replies: { [status]: off } }),
      state('Połączono, MCP włączone', `Dostęp agentów${title} MCP`, { not: 'MCP: wyłączone', linked: true, replies: { [status]: on }, ...access }),
      state('Połączono, MCP wyłączone', `${title} MCP: wyłączone`, { linked: true, replies: { [status]: on }, ...(auto ? { mcp: [`!${key}`] } : { can: ['Włącz'] }) }),
      ...keys({ [status]: on }, 'oauth_login_wait'),
      ...more,
      broken('Błąd wczytywania', { replies: { [status]: fail(offline) } }),
    ],
  });
}

/** Rows shared by the cards that deploy a site. */
const deploying = (key, ready, live, steps = [], done = 'Stronapracownia.example') => [
  state('Gotowe do wdrożenia', 'Strona', { can: ['Wdróż'], linked: true, replies: ready, steps }),
  state('Czekanie na zespół', 'Czekam, aż zespół skończy', { linked: true, replies: ready, steps, busy: true }),
  state('Wdrażanie', 'Sprawdzam i wdrażam', { linked: true, replies: { ...ready, [`${key}_deploy`]: wait }, steps: [...steps, 'Wdróż'] }),
  state('Błąd wdrożenia', 'Wdrożenie nie wyszło', { linked: true, replies: { ...ready, [`${key}_deploy`]: { ok: false, url: null, log } }, steps: [...steps, 'Wdróż'] }),
  state('npm blokuje paczkę', 'Zezwól w tym projekcie i ponów', { linked: true, replies: { ...ready, [`${key}_deploy`]: { ok: false, url: null, log: 'npm error code EALLOWGIT\nRefusing to fetch "github:demo/kit"' } }, steps: [...steps, 'Wdróż'] }),
  state('Wdrożone', done, { can: ['Wdróż'], linked: true, replies: { ...ready, ...live }, steps }),
];

/** Access switch and live connection shared by the local editors. */
const editing = (editor, ready, open, closed) => [
  state('MCP wyłączone', 'MCP jest wyłączone w tym projekcie', { linked: true, replies: ready }),
  state('Włączanie MCP', `Połączono · ${open}`, { linked: true, replies: { ...ready, editor_check: [open] }, steps: ['Włącz MCP'] }),
  state('Edytor zamknięty', closed, { linked: true, mcp: [editor], replies: ready }),
  state('Połączono', `Połączono · ${open}`, { linked: true, mcp: [editor], replies: { ...ready, editor_check: [open] } }),
  state('Błąd połączenia', 'Brak odpowiedzi MCP', { linked: true, mcp: [editor], replies: { ...ready, editor_check: fail('Brak odpowiedzi MCP po 30 s') } }),
];

const mcpLogin = (off, on, server) => [
  state('MCP: do połączenia', off),
  state('MCP: czekanie na przeglądarkę', 'Zatwierdź dostęp agentów w przeglądarce', { can: ['Otwórz ponownie'], replies: { oauth_login_wait: wait }, steps: ['Połącz'] }),
  state('MCP: błąd logowania', denied, { replies: { oauth_login_wait: fail(denied) }, steps: ['Połącz'] }),
  state('MCP: połączone', on, { replies: { oauth_status: { connected: true, loggedIn: true }, mcp_servers: [server] } }),
];
const mcpAfter = server => ({
  oauth_login_wait: { oauth_status: { connected: true, loggedIn: true }, mcp_servers: [server] },
  oauth_connect: { oauth_status: { connected: true, loggedIn: true }, mcp_servers: [server] },
  oauth_disconnect: { oauth_status: { connected: false, loggedIn: true }, mcp_servers: [] },
});

function repository(site, title, cli, server) {
  const ready = { cli: true, account: 'studio', repo: 'studio/portfolio', files: ['src/Portfolio.tsx', 'src/styles.css'], skipped: 1, blocked: [], unpushed: 0, ownEmail: true, name: 'portfolio', host: '' };
  const status = change => ({ repo_status: { ...ready, ...change }, ...('repo' in change && !change.repo ? { [site]: null } : {}) });
  const clean = { repo_status: { ...ready, files: [] } };
  return service({
    key: site, title, card: site, server,
    base: { repo_status: ready, [site]: 'studio/portfolio', repo_login: 'KOOR-2026', repo_publish: { url: `https://${site}.com/studio/portfolio`, sha: 'a1b2c3d' }, oauth_status: { connected: false, loggedIn: false }, install_plan: `winget install ${cli}` },
    after: { repo_publish: clean, install_program: { repo_status: { ...ready, account: null }, missing_programs: [] }, ...mcpAfter(server) },
    states: [
      state('Sprawdzanie konta', 'Sprawdzam konto', { replies: { repo_status: wait } }),
      // the only card without a „Ponów” button after this error
      state('Błąd sprawdzania konta', ['Nie udało się sprawdzić konta', offline], { replies: { repo_status: fail(offline) } }),
      state('Brak Gita', 'Nie zainstalowano', { replies: { repo_status: fail('Nie znaleziono programu git.'), missing_programs: ['git'] } }),
      state(`Brak ${cli}`, 'Nie zainstalowano', { replies: status({ cli: false, account: null }) }),
      state('Logowanie', 'Nie zalogowano', { replies: status({ account: null, repo: null }) }),
      state('Kod do przeglądarki', 'KOOR-2026', { replies: status({ account: null, repo: null }), steps: ['Zaloguj'] }),
      state('Błąd logowania', denied, { replies: { ...status({ account: null, repo: null }), repo_login: fail(denied) }, steps: ['Zaloguj'] }),
      state('Wybór konta', 'Użyj tego', { replies: status({ repo: null }) }),
      state('Nowe repozytorium', 'Nowe repozytorium', { replies: status({ repo: null }), steps: ['Użyj tego'] }),
      state('Wybór widoczności', 'Nowe repozytorium', { can: ['publiczne'], replies: status({ repo: null }), steps: ['Użyj tego', { press: '[aria-label="Widoczność"]' }] }),
      state('Publiczne repozytorium', 'commity mają Twój e-mail', { replies: status({ repo: null }), steps: ['Użyj tego', { press: '[aria-label="Widoczność"]' }, 'publiczne'] }),
      state('Pliki i opis zmiany', 'src/Portfolio.tsx', { has: 'details.files[open]', steps: [{ press: 'details.files summary' }] }),
      state('Aktualizacja strony', 'VercelSam wdroży stronę po wysłaniu', { can: ['Wyślij'], replies: status({ host: 'Vercel' }) }),
      state('Wysłane bez wdrożenia', 'Wysłane na gałąź koordo-preview', { replies: status({ host: 'Vercel' }), steps: [{ press: 'input[aria-label="Zaktualizuj stronę na Vercel"]' }, 'Wyślij'], after: { repo_publish: {} } }),
      state('Klucz w pliku', 'Wygląda na klucz w: .env.local', { replies: status({ blocked: ['.env.local'] }) }),
      state('Czekanie na zespół', 'Czekam, aż zespół skończy', { busy: true }),
      state('Wysyłanie', 'Wysyłam', { replies: { repo_publish: wait }, steps: ['Wyślij'] }),
      state('Błąd wysyłki', 'Nie wysłano', { replies: { repo_publish: fail('Zdalna gałąź ma nowsze zmiany.') }, steps: ['Wyślij'] }),
      state('Wszystko wysłane', `Wszystko jest na ${title}ie`, { linked: true, replies: clean }),
      ...(site === 'github' ? [...keys(clean, '').slice(0, 2), state('Wymiana klucza: ponowne logowanie', denied, { linked: true, replies: { ...clean, repo_login: fail(denied) }, steps: replace })] : []),
      ...(site === 'gitlab' ? mcpLogin('Pozwól agentom widzieć zgłoszenia', 'Agenci widzą zgłoszenia', server) : []),
    ],
  });
}

const servers = {
  vercel: { name: 'vercel', target: 'https://mcp.vercel.com', auto: true },
  gitlab: { name: 'gitlab', target: 'https://gitlab.com/api/v4/mcp', auto: true },
  gcloud: { name: 'gcloud', target: npx('@google-cloud/gcloud-mcp@0.5.3'), cloud_project: 'studio-demo' },
};
const cloud = { config: true, turnstile: false, loggedIn: true, email: 'studio@example.com', authType: 'OAuth', url: null, connect: null };
const supa = { id: 'demo', name: 'Pracownia' };
const supabase = { projects: [supa, { id: 'atlas', name: 'Atlas' }], account: 'studio', linked: null };
const supaLinked = { supabase_status: { ...supabase, linked: supa }, supabase_linked: { prepared: true, linked: supa } };
const gitlabOn = { gitlab: { enabled: true, clientId: 'a1b2' } };
const googleLogin = (extra = {}, enabled = false) => ({ ...supaLinked, smtp_status: null, social_status: { project: 'Pracownia', callback: 'https://demo.supabase.co/auth/v1/callback', site: 'https://pracownia.example', googleProject: null, github: { enabled: true, clientId: 'Iv23demo' }, google: { enabled, clientId: enabled ? '12-demo.apps.googleusercontent.com' : null }, gitlab: { enabled: false, clientId: null }, discord: { enabled: false, clientId: null } }, ...extra });
const discordLogin = googleLogin({}, true);
discordLogin.social_status = { ...discordLogin.social_status, ...gitlabOn };
const sentry = { loggedIn: true, project: 'studio-web', error: null, readOnly: false, loginMethods: ['password', 'GitHub'] };
const sentryNew = { sentry_status: { ...sentry, project: null }, sentry: null };
const issue = { id: '1', title: 'TypeError: filter is undefined', culprit: 'Portfolio.tsx', count: '12', userCount: 4, firstSeen: '2026-12-27T10:00:00Z', lastSeen: '2026-12-28T10:00:00Z', permalink: 'https://sentry.io/demo', level: 'error', project: 'studio-web' };
const firebase = { loggedIn: true, connected: false, account: 'studio@example.com', project: null };
const ready = { ...firebase, connected: true, project: 'studio-demo' };
const made = { app: 'Pracownia', database: 'europe-central2', rules: true };
const google = { node: true, installed: true, account: 'studio@example.com', projects: ['studio-demo', 'portfolio-demo'] };
const late = 'Logowanie nie zostało zatwierdzone w ciągu 5 minut.';
const awsOut = { installed: true, uv: true, loggedIn: false, connected: false, account: null, link: null };
const awsIn = { ...awsOut, loggedIn: true, account: 'Pracownia · 123456789012 · studio' };
const awsLink = { region: 'eu-central-1', app: 'd1demo', name: 'Pracownia', branch: 'main', url: 'https://main.d1demo.amplifyapp.com', repo: true };
const awsOn = { linked: true, replies: { amplify_status: { ...awsIn, connected: true, link: awsLink } } };
const awsWith = (replies, more = {}) => ({ ...awsOn, ...more, replies: { ...awsOn.replies, ...replies } });
const fromGithub = { amplify_status: awsIn, amplify_apps: [], github: 'studio/pracownia' };
const noRepo = 'There was an issue setting up your repository. Please try again later.';
const inRegion = [{ press: '.pick' }, 'Frankfurt (eu-central-1)'];
const vercelReady = { account_name: 'studio', vercel: 'pracownia' };
const railwayIn = { railway_status: { installed: true, loggedIn: true } };
const railwayOut = { railway_status: { installed: true, loggedIn: false } };
const unusual = 'Ten projekt ma własny sposób budowania, więc Netlify potrzebuje pliku netlify.toml.';
const netlifyOut = { netlify_status: { loggedIn: false, account: null }, netlify: null };

export const mcp = [
  { key: 'window', title: 'Okno MCP', items: [
    { id: 'mcp', name: 'Wszystkie usługi' },
    { id: 'window:loading', name: 'Ładowanie', see: 'Ładowanie', page: true, replies: { mcp_servers: wait } },
    { id: 'window:error', name: 'Błąd wczytywania', see: 'Nie udało się wczytać serwerów MCP', page: true, replies: { mcp_servers: fail('Błąd') } },
  ] },
  service({
    key: 'supabase', title: 'Supabase', card: 'supabase',
    server: { name: 'supabase', target: npx('@supabase/mcp-server-supabase@latest', '--project-ref=demo'), auto: true },
    base: { supabase_status: supabase, supabase_linked: { prepared: true, linked: null }, supabase_login_start: 'https://supabase.com/dashboard/cli/login', supabase_create: supa, supabase_connect: supa },
    after: { supabase_login_code: { supabase_status: supabase }, supabase_connect: supaLinked, supabase_create: supaLinked },
    states: [
      state('Sprawdzanie logowania', 'Sprawdzam logowanie', { replies: { supabase_status: wait } }),
      broken('Błąd wczytywania', { replies: { supabase_status: fail(offline) } }),
      signIn({ replies: { supabase_status: { ...supabase, projects: null } } }),
      state('Kod z przeglądarki', 'Wpisz kod z przeglądarki', { replies: { supabase_status: { ...supabase, projects: null } }, steps: ['Zaloguj'] }),
      state('Błędny kod', 'Kod wygasł', { replies: { supabase_status: { ...supabase, projects: null }, supabase_login_code: fail('Kod wygasł.') }, steps: ['Zaloguj', { fill: 'Kod', value: '123456' }, 'Potwierdź'] }),
      state('Wybór konta', 'Użyj tego'),
      state('Wybór albo nowy projekt', ['Użyj istniejącego projektu', 'Albo nowy projekt'], { can: ['Połącz'], steps: ['Użyj tego'] }),
      state('Lista projektów', 'Użyj istniejącego projektu', { can: ['Atlas'], steps: ['Użyj tego', { press: '.pick' }] }),
      ...keyPage(supaLinked),
      state('Błąd łączenia', 'Brak dostępu do projektu', { replies: { supabase_connect: fail('Brak dostępu do projektu.') }, steps: ['Użyj tego', 'Połącz'] }),
      state('Zakładanie projektu', 'Albo nowy projekt', { has: working, replies: { supabase_create: wait }, steps: ['Użyj tego', { fill: 'Nazwa projektu', value: 'Portfolio' }, 'Utwórz'] }),
      state('Błąd zakładania', 'Limit darmowych projektów', { replies: { supabase_create: fail('Limit darmowych projektów został wykorzystany.') }, steps: ['Użyj tego', { fill: 'Nazwa projektu', value: 'Portfolio' }, 'Utwórz'] }),
      state('Projekt połączony', 'E-maile logowania', { linked: true, replies: supaLinked }),
      state('Zmiana projektu', 'Użyj istniejącego projektu', { linked: true, replies: supaLinked, steps: ['Zmień'] }),
      state('E-mail: zgoda w Resend', 'Dokończ w przeglądarce', { linked: true, replies: { ...supaLinked, resend_status: { connected: false, loggedIn: false }, oauth_login_wait: wait }, steps: ['Włącz', 'Połącz Resend'] }),
      state('E-mail: linki na localhost', 'prowadzą na localhost', { linked: true, replies: { ...supaLinked, smtp_status: { project: 'Pracownia', host: 'smtp.resend.com', sender: 'no-reply@pracownia.example', localSite: true } } }),
      state('Logowanie: GitHub', 'Połącz z GitHubem', { linked: true, replies: { ...supaLinked, smtp_status: null }, steps: ['Włącz'] }),
      state('Logowanie: czekanie na GitHub', 'Dokończ w przeglądarce', { linked: true, replies: { ...supaLinked, smtp_status: null, social_github: wait }, steps: ['Włącz', 'Połącz z GitHubem'] }),
      state('Logowanie: GitHub bez odpowiedzi', 'GitHub nie odpowiedział', { linked: true, replies: { ...supaLinked, smtp_status: null, social_github: fail('GitHub nie odpowiedział. Spróbuj ponownie.') }, steps: ['Włącz', 'Połącz z GitHubem'] }),
      state('Logowanie: GitHub ręcznie', 'Utwórz aplikację w GitHub', { linked: true, replies: { ...supaLinked, smtp_status: null }, steps: ['Włącz', 'Mam już aplikację', 'Utwórz ją ręcznie'] }),
      state('Logowanie: GitHub automatycznie włączony', 'Wypróbuj', { linked: true, replies: { ...supaLinked, smtp_status: null }, steps: ['Włącz', 'Połącz z GitHubem'] }),
      state('Logowanie: klucze z GitHub', 'Wklej klucze z GitHub', { linked: true, replies: { ...supaLinked, smtp_status: null }, steps: ['Włącz', 'Mam już aplikację'] }),
      state('Logowanie: GitHub włączony', 'Wypróbuj', { linked: true, replies: { ...supaLinked, smtp_status: null }, steps: ['Włącz', 'Mam już aplikację', { fill: 'Client ID', value: 'Ov23demo' }, { fill: 'Client Secret', value: 'demo' }, 'Włącz GitHub'] }),
      state('Logowanie: GitLab', 'read_user', { linked: true, replies: googleLogin({}, true), steps: ['Włącz'] }),
      state('Logowanie: Discord', 'Add Redirect', { linked: true, replies: discordLogin, steps: ['Włącz'] }),
      state('Logowanie: Google', 'Połącz z Google', { linked: true, replies: googleLogin(), steps: ['Włącz'] }),
      state('Logowanie: czekanie na Google', 'studio@example.com', { linked: true, replies: googleLogin({ social_google: wait, gcloud_status: google }), steps: ['Włącz', 'Połącz z Google'] }),
      state('Logowanie: brak pliku z Google', 'nie ma nowego klucza', { linked: true, replies: googleLogin({ social_google: fail('W Pobranych nie ma nowego klucza z Google. Spróbuj ponownie albo wklej klucze.') }), steps: ['Włącz', 'Połącz z Google'] }),
      state('Logowanie: klucze z Google', 'Wklej klucze z Google', { linked: true, replies: googleLogin(), steps: ['Włącz', 'Mam już aplikację'] }),
      state('Logowanie: Google włączony', 'Usuń z Pobranych plik', { linked: true, replies: googleLogin(), after: { social_google: googleLogin({}, true) }, steps: ['Włącz', 'Połącz z Google'] }),
    ],
    extra: [
      ['mail', 'E-mail 1: połącz Resend'], ['domain', 'E-mail 2: domena'], ['dns', 'E-mail 3: rekordy DNS', 'Po potwierdzeniu odczekaj do 10 sekund.'],
      ['cloudflare', 'E-mail 3: Cloudflare', 'Symulacja potwierdzenia rekordów w Cloudflare.'], ['sender', 'E-mail 4: nadawca'], ['sent', 'E-mail 5: wysyłka aktywna'],
    ].map(([id, name, hint]) => ({ id, name, hint })),
  }),
  oauth('meshy', 'Meshy AI', 'https://mcp.meshy.ai/mcp', [
    state('Saldo', 'Kredyty: 91 · Pobrania modeli: 0', { linked: true, can: ['Odśwież'], replies: { meshy_status: { connected: true, loggedIn: true } } }),
    state('Saldo: bez limitu pobrań', 'Pobrania modeli: bez limitu', { linked: true, replies: { meshy_status: { connected: true, loggedIn: true }, meshy_balance: { credits: 1200, downloads: null } } }),
    state('Saldo: brak odpowiedzi', 'Nie udało się sprawdzić salda', { linked: true, can: ['Odśwież'], replies: { meshy_status: { connected: true, loggedIn: true }, meshy_balance: null } }),
  ]),
  service({ key: 'polyhaven', title: 'Poly Haven', server: { name: 'polyhaven', target: 'Koordo --polyhaven-mcp' } }),
  oauth('neon', 'Neon', 'https://mcp.neon.tech/mcp'),
  oauth('stripe', 'Stripe', 'https://mcp.stripe.com'),
  oauth('resend', 'Resend', 'https://mcp.resend.com/mcp', [
    state('Aktywny nadawca', 'Nadawca: no-reply@pracownia.example', { linked: true, replies: { resend_status: { connected: true, loggedIn: true, sender: 'no-reply@pracownia.example' } } }),
  ]),
  oauth('magic', '21st.dev', 'https://21st.dev/api/mcp'),
  forgegui(),
  higgsfield(),
  { key: 'meta', title: 'Meta', items: [{ id: 'meta:0', name: 'Okno MCP: Meta', page: true, see: 'Meta', tile: 'Meta', replies: { mcp_servers: [] } }] },
  { key: 'instagram', title: 'Instagram', items: [{ id: 'instagram:0', name: 'Okno MCP: po??czenie konta', page: true, see: 'Instagram', tile: 'Instagram', replies: { mcp_servers: [] } }] },
  repository('github', 'GitHub', 'GitHub CLI', { name: 'github', target: 'https://api.githubcopilot.com/mcp/readonly', auto: true }),
  repository('gitlab', 'GitLab', 'GitLab CLI', servers.gitlab),
  service({
    key: 'vercel', title: 'Vercel', card: 'vercel', server: servers.vercel,
    base: { account_name: 'studio', vercel_logged_in: true, vercel: null, vercel_site: null, github: 'studio/portfolio', oauth_status: { connected: false, loggedIn: false }, vercel_deploy: { ok: true, url, log: '' } },
    after: { vercel_login: { account_name: 'studio', vercel_logged_in: true }, vercel_deploy: { vercel_site: url }, host_send_secrets: { host_secret_names: [] }, ...mcpAfter(servers.vercel) },
    states: [
      state('Sprawdzanie logowania', 'Sprawdzam logowanie', { replies: { account_name: wait } }),
      broken('Błąd wczytywania', { replies: { account_name: fail(offline) } }),
      signIn({ replies: { account_name: null, vercel_logged_in: false } }),
      state('Czekanie na przeglądarkę', browserLogin, { can: ['Otwórz ponownie'], replies: { account_name: null, vercel_logged_in: false, vercel_login: wait }, steps: ['Zaloguj'] }),
      state('Błąd logowania', denied, { replies: { account_name: null, vercel_logged_in: false, vercel_login: fail(denied) }, steps: ['Zaloguj'] }),
      state('Wybór konta', 'Użyj tego'),
      ...deploying('vercel', vercelReady, { vercel_site: url }),
      state('Wdrażanie po pushu', 'Wdrażanie po pushuWyłączone', { can: ['Włącz'], linked: true, replies: { ...vercelReady, vercel_site: url } }),
      state('Czekanie na repozytorium', 'Czekam na repozytorium na GitHubie', { linked: true, replies: { ...vercelReady, vercel_site: url, github: null }, steps: ['Włącz'] }),
      state('Łączenie repozytorium', 'Łączę repozytorium', { linked: true, replies: { ...vercelReady, vercel_site: url, vercel_connect: wait }, steps: ['Włącz'] }),
      state('Brak dostępu do GitHuba', 'Daj dostęp', { linked: true, replies: { ...vercelReady, vercel_site: url, vercel_connect: fail('Vercel nie widzi repozytorium studio/portfolio.') }, steps: ['Włącz'] }),
      state('Konto bez GitHuba', 'GitHub na koncie Vercel', { can: ['Dodaj GitHuba'], not: 'Daj dostęp', linked: true, replies: { ...vercelReady, vercel_site: url, vercel_connect: fail('Vercel: Failed to link studio/portfolio. You need to add a Login\nConnection to your GitHub account first.') }, steps: ['Włącz'] }),
      state('Repozytorium połączone', 'Wdrażanie po pushuWłączone, z GitHuba', { linked: true, replies: { ...vercelReady, vercel_site: url }, steps: ['Włącz'] }),
      secrets('Vercel', { replies: { ...vercelReady, vercel_site: url, host_secret_names: ['STRIPE_SECRET_KEY'] } }),
      ...mcpLogin('Pozwól agentom widzieć wdrożenia', 'Agenci widzą wdrożenia', servers.vercel).map(s => ({ ...s, replies: { ...vercelReady, ...s.replies } })),
    ],
  }),
  service({
    key: 'netlify', title: 'Netlify', card: 'netlify', server: { name: 'netlify', target: npx('@netlify/mcp'), auto: true },
    base: { netlify_status: { loggedIn: true, account: 'studio' }, netlify: null, netlify_deploy: { ok: true, url, log: '' } },
    after: { netlify_login: { netlify_status: { loggedIn: true, account: 'studio' } }, netlify_deploy: { netlify: url }, host_send_secrets: { host_secret_names: [] } },
    states: [
      state('Sprawdzanie logowania', 'Sprawdzam logowanie', { replies: { netlify_status: wait } }),
      broken('Błąd wczytywania', { replies: { netlify_status: fail(offline) } }),
      signIn({ replies: netlifyOut }),
      state('Czekanie na przeglądarkę', browserLogin, { replies: { ...netlifyOut, netlify_login: wait }, steps: ['Zaloguj'] }),
      state('Błąd logowania', denied, { replies: { ...netlifyOut, netlify_login: fail(denied) }, steps: ['Zaloguj'] }),
      state('Wybór konta', 'Użyj tego'),
      ...deploying('netlify', { netlify: '' }, { netlify: url }),
      state('Wdrażanie po pushu', 'Wdrażanie po pushuWyłączone', { can: ['Włącz'], linked: true, replies: { netlify: url } }),
      state('Łączenie repozytorium', 'Łączę repozytorium', { linked: true, replies: { netlify: url, github: 'studio/portfolio', netlify_connect: wait }, steps: ['Włącz'] }),
      state('Błąd łączenia', 'Nie udało się połączyć repozytorium', { can: ['Ponów'], not: 'Zleć zespołowi', linked: true, replies: { netlify: url, github: 'studio/portfolio', netlify_connect: fail(offline) }, steps: ['Włącz'] }),
      state('Nietypowe budowanie', 'Potrzebny netlify.toml', { can: ['Zleć zespołowi'], linked: true, replies: { netlify: url, github: 'studio/portfolio', netlify_connect: fail(unusual) }, steps: ['Włącz'] }),
      state('Zlecone zespołowi', 'Zespół dodaje netlify.toml', { not: 'własny sposób budowania', linked: true, replies: { netlify: url, github: 'studio/portfolio', netlify_connect: fail(unusual) }, steps: ['Włącz', 'Zleć zespołowi'] }),
      state('Repozytorium połączone', 'Wdrażanie po pushuWłączone, z GitHuba', { linked: true, replies: { netlify: url, github: 'studio/portfolio' }, steps: ['Włącz'] }),
      secrets('Netlify', { replies: { netlify: url, host_secret_names: ['STRIPE_SECRET_KEY'] } }),
    ],
  }),
  service({
    key: 'cloudflare', title: 'Cloudflare', card: 'cloud', server: { name: 'cloudflare', target: 'https://mcp.cloudflare.com/mcp', auto: true },
    base: { cloud_status: cloud, cloud_login: null, cloud_mcp: true, cloud_deploy: { ok: true, url, log: '' }, cloudflare: { config: true, url: null } },
    after: { cloud_login: { cloud_status: cloud }, cloud_deploy: { cloud_status: { ...cloud, url }, cloudflare: { config: true, url } }, cloud_send_secrets: { cloud_secret_names: [] } },
    states: [
      state('Sprawdzanie logowania', 'Sprawdzam logowanie', { replies: { cloud_status: wait } }),
      broken('Błąd sprawdzania konta', { replies: { cloud_status: fail(offline) } }),
      signIn({ replies: { cloud_status: { ...cloud, loggedIn: false } } }),
      state('Czekanie na przeglądarkę', browserLogin, { can: ['Otwórz ponownie'], replies: { cloud_status: { ...cloud, loggedIn: false }, cloud_login: wait }, steps: ['Zaloguj'] }),
      state('Błąd logowania', denied, { replies: { cloud_status: { ...cloud, loggedIn: false }, cloud_login: fail(denied) }, steps: ['Zaloguj'] }),
      state('Wybór konta', 'Użyj tego', { replies: { cloud_status: { ...cloud, config: false }, cloudflare: { config: false, url: null } } }),
      state('MCP: sprawdzanie', 'Sprawdzam dostęp agentów', { linked: true, replies: { cloud_mcp: wait } }),
      ...keys({}, 'cloud_login'),
      state('MCP: nie odpowiada', 'MCP Cloudflare nie odpowiada', { linked: true, replies: { cloud_mcp: false } }),
      state('MCP: połączone', 'Dostęp agentówCloudflare MCP', { not: 'nie odpowiada', linked: true }),
      state('Brak konfiguracji', 'Zespół przygotuje wrangler.jsonc', { linked: true, mcp: ['cloudflare'], replies: { cloud_status: { ...cloud, config: false } } }),
      state('Turnstile', 'ProjektTurnstile', { linked: true, replies: { cloud_status: { ...cloud, config: false, turnstile: true }, cloudflare: { config: false, url: null, turnstile: true } } }),
      ...deploying('cloud', {}, { cloud_status: { ...cloud, url }, cloudflare: { config: true, url } }, [], 'StronaWdrożona'),
      state('Wdrażanie po pushu', 'Wdrażanie po pushuWyłączone', { can: ['Włącz'], linked: true, replies: { cloud_status: { ...cloud, connect: 'https://dash.cloudflare.com' } } }),
      state('Potwierdzenie zmiany', 'Połącz repozytorium w Settings → Builds.', { can: ['Anuluj', 'Potwierdź'], linked: true, replies: { cloud_status: { ...cloud, connect: 'https://dash.cloudflare.com' } }, steps: ['Włącz'] }),
      secrets('Cloudflare', { replies: { cloud_secret_names: ['STRIPE_SECRET_KEY'] } }),
      state('Klucze tylko lokalnie', ['Tylko „Wdróż” dodaje klucze z .env (1)', 'VITE_API_URL'], { linked: true, replies: { cloud_status: { ...cloud, connect: 'https://dash.cloudflare.com' }, cloud_env_names: ['VITE_API_URL'] } }),
    ],
  }),
  service({
    key: 'railway', title: 'Railway', card: 'railway', server: { name: 'railway', target: 'railway mcp', auto: true },
    base: { ...railwayIn, railway: '', account_name: 'studio', railway_deploy: { ok: true, url, log: '' } },
    after: { railway_install: railwayOut, railway_login: railwayIn, railway_deploy: { railway: url } },
    states: [
      state('Sprawdzanie logowania', 'Sprawdzam logowanie', { replies: { railway_status: wait } }),
      state('Brak CLI', 'Railway CLINie zainstalowano', { can: ['Zainstaluj'], replies: { railway_status: { installed: false, loggedIn: false } } }),
      state('Instalowanie CLI', 'Instaluję CLI Railway', { replies: { railway_status: { installed: false, loggedIn: false }, railway_install: wait }, steps: ['Zainstaluj'] }),
      state('Błąd instalacji', 'npm nie odpowiada', { replies: { railway_status: { installed: false, loggedIn: false }, railway_install: fail('npm nie odpowiada.') }, steps: ['Zainstaluj'] }),
      signIn({ replies: railwayOut }),
      state('Czekanie na przeglądarkę', browserLogin, { can: ['Otwórz ponownie'], replies: { ...railwayOut, railway_login: wait }, steps: ['Zaloguj'] }),
      state('Błąd logowania', denied, { replies: { ...railwayOut, railway_login: fail(denied) }, steps: ['Zaloguj'] }),
      state('Wybór konta', 'Użyj tego'),
      ...deploying('railway', {}, { railway: url }, ['Użyj tego']),
    ],
  }),
  service({
    key: 'sentry', title: 'Sentry', card: 'sentry', server: { name: 'sentry', target: npx('sentry@latest', 'mcp', '--skills', 'inspect,triage'), auto: true },
    base: {
      sentry_status: sentry, sentry: { org: 'studio', project: 'studio-web' }, account_name: 'studio@example.com', sentry_issues: [issue],
      sentry_projects: [{ org: 'studio', project: '*', name: 'Wszystkie projekty', all: true }, { org: 'studio', project: 'studio-web', name: 'Studio Web', all: false }],
      sentry_wired: { dsn: 'https://demo@o1.ingest.sentry.io/1', wired: true }, sentry_domains: { allowed: ['pracownia.example'], sites: ['pracownia.example'] }, sentry_allow: ['pracownia.example'],
    },
    after: { sentry_login: { sentry_status: sentry }, sentry_choose: { sentry_status: sentry }, sentry_create: { sentry_status: sentry } },
    states: [
      state('Sprawdzanie logowania', 'Sprawdzam logowanie', { replies: { sentry_status: wait } }),
      state('Logowanie', 'Nie zalogowano', { replies: { sentry_status: { ...sentry, loggedIn: false } } }),
      state('Czekanie na przeglądarkę', browserLogin, { replies: { sentry_status: { ...sentry, loggedIn: false }, sentry_login: wait }, steps: ['Zaloguj'] }),
      state('Błąd logowania', denied, { replies: { sentry_status: { ...sentry, loggedIn: false }, sentry_login: fail(denied) }, steps: ['Zaloguj'] }),
      state('Token wygasł', 'Token wygasł', { replies: { sentry_status: { ...sentry, loggedIn: false, error: 'Token wygasł.' } } }),
      state('Tylko odczyt', 'Tylko odczyt', { linked: true, replies: { sentry_status: { ...sentry, readOnly: true } } }),
      state('Czytanie projektów', 'Czytam Twoje projekty w Sentry', { replies: { ...sentryNew, sentry_projects: wait } }),
      state('Wybór albo nowy projekt', 'Projekty tej aplikacji', { replies: sentryNew }),
      state('Lista projektów', 'Projekty tej aplikacji', { can: ['Wszystkie projekty (studio)'], replies: sentryNew, steps: [{ press: '.pick' }] }),
      state('Tworzenie projektu', 'Tworzę', { replies: { ...sentryNew, sentry_create: wait }, steps: ['Utwórz'] }),
      state('Brak prawa tworzenia', 'z prawem tworzenia projektów', { replies: { ...sentryNew, sentry_create: fail('Brak uprawnienia project:write') }, steps: ['Utwórz'] }),
      state('Konto bez projektów', 'nie ma jeszcze projektów w Sentry', { replies: { ...sentryNew, sentry_projects: [] } }),
      state('Błąd listy projektów', 'Nie udało się odczytać projektów', { replies: { ...sentryNew, sentry_projects: fail('Brak połączenia z internetem.') } }),
      state('Klucz: wpinanie w kod', 'Koordynator', { linked: true, replies: { sentry_wired: { dsn: 'https://demo@o1.ingest.sentry.io/1', wired: false } } }),
      state('Klucz: gotowy w kodzie', 'działa po wdrożeniu strony', { linked: true }),
      state('Klucz: aplikacja lub gra', 'Klucz projektu (DSN)', { linked: true, replies: { server_status: [{ folder, kind: 'app', script: 'tauri dev', running: false, installing: false, ready: false, url: null, error: null, log: '' }] } }),
      state('Domeny: każda strona', 'Każda strona może tu wysyłać błędy', { linked: true, replies: { sentry_domains: { allowed: ['*'], sites: ['pracownia.example'] } } }),
      state('Domeny: ograniczone', 'Dozwolone stronypracownia.example', { linked: true }),
      state('Domeny: brak uprawnienia', 'project:write', { linked: true, replies: { sentry_domains: { allowed: ['*'], sites: ['pracownia.example'] }, sentry_allow: fail('Brak uprawnienia project:write') }, steps: ['Ogranicz'] }),
      state('Błędy: do sprawdzenia', 'Nierozwiązane błędy', { linked: true }),
      state('Błędy: znalezione', 'Napraw', { linked: true, steps: ['Sprawdź'] }),
      state('Błędy: naprawianie', 'Zespół je naprawia', { linked: true, steps: ['Sprawdź', 'Napraw'] }),
      state('Błędy: brak', 'Brak', { linked: true, replies: { sentry_issues: [] }, steps: ['Sprawdź'] }),
      state('Błędy: nie wczytano', 'Sentry nie odpowiada', { linked: true, replies: { sentry_issues: fail('Sentry nie odpowiada.') }, steps: ['Sprawdź'] }),
    ],
  }),
  service({
    key: 'gcloud', title: 'Google Cloud', card: 'gcloud', server: servers.gcloud,
    base: { install_plan: 'winget install Google.CloudSDK' },
    after: { install_program: { gcloud_status: { node: true, installed: true } } },
    states: [
      state('Połączenie od zera', 'Nie zalogowano', { hint: 'Zaloguj się, wybierz studio-demo i włącz dostęp dla agentów.' }),
      state('Czekanie na gcloud', 'Sprawdzam Google Cloud', { replies: { gcloud_status: wait } }),
      state('Brak Node.js', 'Nie zainstalowano', { replies: { gcloud_status: { node: false, installed: true } } }),
      state('Brak Google Cloud CLI', 'Nie zainstalowano', { replies: { gcloud_status: { node: true, installed: false } } }),
      state('Instalowanie', 'Trwa pobieranie i instalacja', { replies: { gcloud_status: { node: true, installed: false }, install_program: wait }, steps: ['Zainstaluj'] }),
      state('Błąd instalacji', 'winget nie odpowiada', { replies: { gcloud_status: { node: true, installed: false }, install_program: fail('winget nie odpowiada.') }, steps: ['Zainstaluj'] }),
      state('Instalacja tylko ręczna', 'Instrukcja', { replies: { gcloud_status: { node: true, installed: false }, install_plan: null } }),
      state('Czekanie na logowanie', browserLogin, { replies: { gcloud_status: { node: true, installed: true } }, after: { gcloud_status: { gcloud_status: wait } }, steps: ['Zaloguj'] }),
      state('Wybór projektu', 'Domyślny projekt', { replies: { gcloud_status: google } }),
      state('MCP: wyłączone', 'Dostęp agentówWyłączony', { linked: true, replies: { gcloud_status: { ...google, project: 'studio-demo' } } }),
      state('MCP: włączone', 'Dostęp agentówWłączony', { linked: true, mcp: ['gcloud'], replies: { gcloud_status: { ...google, project: 'studio-demo' } } }),
      state('Błąd', 'Token wygasł', { replies: { gcloud_status: { node: true, installed: true, error: 'Token wygasł. Zaloguj się ponownie.' } } }),
    ],
  }),
  service({
    key: 'amplify', title: 'AWS Amplify', card: 'amplify', server: { name: 'amplify', target: 'uvx mcp-proxy-for-aws-cli@2.0.3', cloud_project: 'Pracownia', site: 'https://main.d1demo.amplifyapp.com' },
    base: { amplify_status: awsOut, amplify_login: null, amplify_apps: [{ id: 'd1demo', name: 'Pracownia' }, { id: 'd2demo', name: 'Portfolio' }], amplify_branches: ['main', 'dev'], amplify_select: awsLink, amplify_job: null, amplify_deploy: { id: '8', state: 'running' }, install_plan: 'winget install Amazon.AWSCLI' },
    after: { amplify_login: { amplify_status: awsIn }, install_program: { amplify_status: awsOut }, amplify_deploy: { amplify_job: { id: '8', state: 'running' } } },
    states: [
      state('Sprawdzanie logowania', 'Sprawdzam logowanie', { replies: { amplify_status: wait } }),
      state('Brak AWS CLI', 'AWS CLI 2.32+Nie zainstalowano albo za stara wersja', { can: ['Zainstaluj'], not: 'Zaloguj', replies: { amplify_status: { ...awsOut, installed: false } } }),
      state('Instalowanie', 'Trwa pobieranie i instalacja', { has: working, replies: { amplify_status: { ...awsOut, installed: false }, install_program: wait }, steps: ['Zainstaluj'] }),
      state('Błąd instalacji', 'winget nie odpowiada', { replies: { amplify_status: { ...awsOut, installed: false }, install_program: fail('winget nie odpowiada.') }, after: { install_program: {} }, steps: ['Zainstaluj'] }),
      state('Instalacja tylko ręczna', 'Nie zainstalowano', { can: ['Instrukcja ↗'], replies: { amplify_status: { ...awsOut, installed: false }, install_plan: null } }),
      signIn(),
      state('Czekanie na przeglądarkę', browserLogin, { can: ['Otwórz ponownie'], replies: { amplify_login: wait }, steps: ['Zaloguj'] }),
      state('Logowanie niezatwierdzone', `Konto${late}`, { can: ['Zaloguj'], not: 'Logowanie nie wyszło', replies: { amplify_login: fail(late) }, after: { amplify_login: {} }, steps: ['Zaloguj'] }),
      state('Błąd logowania z wydrukiem', ['Logowanie nie wyszło', 'error TS2322'], { can: ['Zaloguj'], replies: { amplify_login: fail(log) }, after: { amplify_login: {} }, steps: ['Zaloguj'] }),
      state('Wybór regionu', ['Pracownia · 123456789012 · studio', 'Wybierz region'], { can: ['Inne konto'], not: 'Aplikacja', steps: ['Zaloguj'] }),
      state('Lista regionów', 'Wybierz region', { can: ['Frankfurt (eu-central-1)'], replies: { amplify_status: awsIn }, steps: [{ press: '.pick' }] }),
      state('Wczytywanie aplikacji', 'Wczytuję aplikacje', { replies: { amplify_status: awsIn, amplify_apps: wait }, steps: inRegion }),
      state('Wybór aplikacji', 'Wybierz aplikację', { replies: { amplify_status: awsIn }, steps: inRegion }),
      state('Jedyna aplikacja wybrana sama', ['Pracownia', 'main'], { can: ['Połącz'], replies: { amplify_status: awsIn, amplify_apps: [{ id: 'd1demo', name: 'Pracownia' }] }, steps: inRegion }),
      state('Projekt bez repozytorium', ['Projekt nie jest jeszcze wysłany', 'GitHubPołącz', 'GitLabPołącz'], { can: ['Połącz'], not: 'Aplikacja', replies: { amplify_status: awsIn, amplify_apps: [], github: null, gitlab: null }, steps: inRegion }),
      state('Brak aplikacji w regionie', ['GitHub · studio/pracownia', 'Strona będzie publiczna'], { can: ['Utwórz'], replies: fromGithub, steps: inRegion }),
      state('Tworzenie aplikacji', 'Tworzę aplikację', { replies: { ...fromGithub, amplify_create: wait }, steps: [...inRegion, 'Utwórz'] }),
      state('Aplikacja utworzona', ['Pracownia', 'Amplify buduje stronę'], { can: ['Zmień'], not: 'Nowa aplikacja', replies: { ...fromGithub, amplify_create: awsLink }, after: { amplify_create: { amplify_status: { ...awsIn, connected: true, link: awsLink }, amplify_job: { id: '1', state: 'running' } } }, steps: [...inRegion, 'Utwórz'] }),
      state('Pliki strony niewysłane', 'Nie ma ich jeszcze na GitHubie', { can: ['Wyślij'], not: 'Nowa aplikacja', replies: { ...fromGithub, amplify_create: null }, steps: [...inRegion, 'Utwórz'] }),
      state('Brak dostępu do GitHuba', ['Zainstaluj Amplify na GitHubie', noRepo], { can: ['Daj dostęp', 'Utwórz'], replies: { ...fromGithub, amplify_create: fail(noRepo) }, steps: [...inRegion, 'Utwórz'] }),
      state('Błąd tworzenia aplikacji', offline, { can: ['Utwórz'], not: 'Dostęp do GitHuba', replies: { ...fromGithub, amplify_create: fail(offline) }, steps: [...inRegion, 'Utwórz'] }),
      state('Kolejna aplikacja z repozytorium', 'Strona będzie publiczna', { can: ['Utwórz'], not: 'Połącz', replies: { amplify_status: awsIn, github: 'studio/pracownia' }, steps: [...inRegion, { press: '[aria-label^="Aplikacja"]' }, 'Nowa aplikacja'] }),
      state('Brak aplikacji, projekt na GitLabie', 'GitLab · studio/pracownia', { can: ['Utwórz'], replies: { amplify_status: awsIn, amplify_apps: [], github: null, gitlab: 'studio/pracownia' }, steps: inRegion }),
      state('Błąd wczytywania aplikacji', offline, { can: ['Ponów'], replies: { amplify_status: awsIn, amplify_apps: fail(offline) }, steps: inRegion }),
      state('Aplikacja bez gałęzi', 'nie ma jeszcze gałęzi', { replies: { amplify_status: awsIn, amplify_apps: [{ id: 'd1demo', name: 'Pracownia' }], amplify_branches: [] }, steps: inRegion }),
      state('Błąd wczytywania gałęzi', offline, { can: ['Ponów'], replies: { amplify_status: awsIn, amplify_apps: [{ id: 'd1demo', name: 'Pracownia' }], amplify_branches: fail(offline) }, steps: inRegion }),
      state('Błąd łączenia', offline, { can: ['Połącz'], replies: { amplify_status: awsIn, amplify_apps: [{ id: 'd1demo', name: 'Pracownia' }], amplify_select: fail(offline) }, steps: [...inRegion, 'Połącz'] }),
      state('Połączono po wyborze', ['Buduje kod z repozytorium', 'Dostęp agentówWyłączony'], { can: ['Wdróż', 'Zmień'], replies: { amplify_status: awsIn, amplify_apps: [{ id: 'd1demo', name: 'Pracownia' }] }, steps: [...inRegion, 'Połącz'] }),
      state('MCP: wyłączone', 'Dostęp agentówWyłączony', { can: ['Włącz', 'Wdróż'], ...awsOn }),
      state('MCP: włączone', 'Dostęp agentówWłączony, całe konto AWS', { can: ['Wyłącz'], mcp: ['amplify'], ...awsOn }),
      state('Brak uv', ['Uruchamia serwer MCP', 'Najpierw zainstaluj uv'], { can: ['Zainstaluj', 'Wdróż'], ...awsWith({ amplify_status: { ...awsIn, uv: false, connected: true, link: awsLink } }) }),
      state('Wdrażanie', 'Amplify buduje stronę', { has: working, ...awsOn, steps: ['Wdróż'] }),
      state('Edycja połączenia', ['Konsola AWS', 'Frankfurt', 'Pracownia', 'main'], { can: ['Anuluj', 'Odłącz'], has: '.supabase-controls button.action:disabled', ...awsWith({ amplify_branches: ['dev', 'main'] }), steps: ['Zmień'] }),
      state('Zmiana gałęzi', 'dev', { can: ['Połącz'], ...awsOn, steps: ['Zmień', { press: '[aria-label^="Gałąź"]' }, 'dev'] }),
      state('Anulowanie zmiany', 'Pracownia · main', { can: ['Zmień'], not: 'Odłącz', ...awsOn, steps: ['Zmień', 'Anuluj'] }),
      state('Wdrożone', 'StronaWdrożone · main.d1demo.amplifyapp.com', { can: ['Wdróż'], ...awsWith({ amplify_job: { id: '7', state: 'ok' } }) }),
      state('Budowanie nie wyszło', 'Ostatnie budowanie nie wyszło', { can: ['Wdróż'], ...awsWith({ amplify_job: { id: '7', state: 'failed' } }) }),
      state('Błąd wdrożenia', 'AccessDenied', { can: ['Wdróż'], ...awsWith({ amplify_deploy: fail('AccessDeniedException') }, { after: { amplify_deploy: {} } }), steps: ['Wdróż'] }),
      state('Aplikacja bez repozytorium', 'nie ma repozytorium', { not: 'Wdróż', ...awsWith({ amplify_status: { ...awsIn, connected: true, link: { ...awsLink, repo: false } } }) }),
      state('Odłączono', 'Wybierz region', { not: 'Dostęp agentów', ...awsWith({ amplify_select: null }), steps: ['Zmień', 'Odłącz'] }),
      broken('Błąd wczytywania', { replies: { amplify_status: fail(offline) } }),
    ],
  }),
  service({
    key: 'blender', title: 'Blender', card: 'blender', found: true, server: { name: 'blender', target: 'koordo --blender-mcp', editor: true },
    base: { blender_status: { installed: true, ready: false }, editor_check: [], install_plan: 'winget install BlenderFoundation.Blender' },
    after: { install_program: { blender_status: { installed: true, ready: false } }, blender_connect: { blender_status: { installed: true, ready: true } } },
    states: [
      state('Brak Blendera', 'Zainstaluj Blendera 5.1', { replies: { blender_status: { installed: false, ready: false } } }),
      state('Instalowanie', 'Instaluję', { replies: { blender_status: { installed: false, ready: false }, install_program: wait }, steps: ['Zainstaluj'] }),
      state('Do połączenia', 'Zainstaluj i połącz'),
      state('Łączenie', 'Łączę', { replies: { blender_connect: wait }, steps: ['Zainstaluj i połącz'] }),
      state('Błąd łączenia', 'Zamknij Blendera i spróbuj', { replies: { blender_connect: fail('Zamknij Blendera i spróbuj ponownie.') }, steps: ['Zainstaluj i połącz'] }),
      state('Otwieranie Blendera', 'Otwórz Blendera', { has: working, linked: true, mcp: ['blender'], replies: { blender_status: { installed: true, ready: true }, blender_open: wait }, steps: ['Otwórz Blendera'] }),
      ...editing('blender', { blender_status: { installed: true, ready: true } }, 'modele.blend', 'Blender nie odpowiada'),
    ],
  }),
  service({
    key: 'comfyui', title: 'ComfyUI', card: 'comfyui', found: true, server: { name: 'comfyui', target: 'comfy-mcp', editor: true },
    base: { comfyui_status: { installed: true, ready: false }, editor_check: [], install_plan: 'winget install Comfy.ComfyUI-Desktop' },
    after: { install_program: { comfyui_status: { installed: true, ready: false } }, comfyui_connect: { comfyui_status: { installed: true, ready: true } } },
    states: [
      state('Brak ComfyUI', ['Zainstaluj ComfyUI', 'mocnej karty graficznej'], { can: ['Zainstaluj'], replies: { comfyui_status: { installed: false, ready: false } } }),
      state('Instalowanie', 'Instaluję', { has: working, replies: { comfyui_status: { installed: false, ready: false }, install_program: wait }, steps: ['Zainstaluj'] }),
      state('Do połączenia', 'Serwer MCP', { can: ['Zainstaluj i połącz'] }),
      state('Łączenie', 'Łączę', { has: working, replies: { comfyui_connect: wait }, steps: ['Zainstaluj i połącz'] }),
      state('Błąd łączenia', offline, { can: ['Zainstaluj i połącz'], replies: { comfyui_connect: fail(offline) }, after: { comfyui_connect: {} }, steps: ['Zainstaluj i połącz'] }),
      state('Połączono po instalacji', 'ComfyUI nie działa', { can: ['Otwórz ComfyUI'], linked: true, replies: { comfyui_connect: null }, steps: ['Zainstaluj i połącz'] }),
      state('Po otwarciu', 'Uruchom ComfyUI w jego oknie', { linked: true, mcp: ['comfyui'], replies: { comfyui_status: { installed: true, ready: true }, comfyui_open: null }, steps: ['Otwórz ComfyUI'] }),
      state('Błąd otwierania', 'Nie ma Comfy Desktop', { can: ['Otwórz ComfyUI'], linked: true, mcp: ['comfyui'], replies: { comfyui_status: { installed: true, ready: true }, comfyui_open: fail('Nie ma Comfy Desktop.') }, steps: ['Otwórz ComfyUI'] }),
      ...editing('comfyui', { comfyui_status: { installed: true, ready: true } }, 'ComfyUI 0.50.0', 'ComfyUI nie działa'),
    ],
  }),
  service({
    key: 'roblox', title: 'Roblox Studio', card: 'roblox', found: true, server: { name: 'roblox', target: 'StudioMCP --stdio', editor: true },
    base: { rojo: { installed: false, projects: [] }, roblox_status: { supported: true, installed: true, ready: false }, editor_check: [], install_plan: 'winget install Roblox.RobloxStudio' },
    after: { install_program: { roblox_status: { supported: true, installed: true, ready: false } } },
    states: [
      state('Nieobsługiwany system', 'działa tylko na Windowsie i macOS', { replies: { roblox_status: { supported: false, installed: false, ready: false } } }),
      state('Rojo bez CLI', 'Zainstaluj Rojo', { can: ['Zainstaluj Rojo'] }),
      state('Nowy projekt Rojo', 'Skonfiguruj', { replies: { rojo: { installed: true, projects: [] } }, can: ['Skonfiguruj'] }),
      state('Wybór projektu Rojo', 'Uruchom Rojo', { replies: { rojo: { installed: true, projects: ['default.project.json', 'test.project.json'] } }, can: ['Uruchom Rojo'] }),
      state('Serwer Rojo', '127.0.0.1:34872', { replies: { rojo: { installed: true, ready: true, port: 34872, projects: ['default.project.json'], project: 'default.project.json', plugin: true } }, can: ['Zatrzymaj'] }),
      state('Serwer Rojo bez wtyczki', 'Wtyczka Studio', { replies: { rojo: { installed: true, ready: true, port: 34872, projects: ['default.project.json'], project: 'default.project.json' } }, can: ['Wtyczka Studio', 'Zatrzymaj'] }),
      state('Błąd Rojo', 'Port zajęty', { replies: { rojo: fail('Port zajęty') }, can: ['Odśwież'] }),
      state('Brak Studio', 'Zainstaluj Studio', { replies: { roblox_status: { supported: true, installed: false, ready: false } } }),
      state('Instalowanie', 'Instaluję', { replies: { roblox_status: { supported: true, installed: false, ready: false }, install_program: wait }, steps: ['Zainstaluj'] }),
      state('Czekanie na pliki Studio', 'Czekam na pliki Studio'),
      state('Błąd otwierania', 'Nie udało się otworzyć Studio', { replies: { roblox_open: fail('Nie udało się otworzyć Studio.') }, steps: ['Otwórz Studio'] }),
      state('Otwieranie Studio', 'Otwórz Studio', { has: working, replies: { roblox_status: { supported: true, installed: true, ready: true } }, steps: ['Otwórz Studio'] }),
      state('Studio otwarte', 'Studio jest otwarte', { linked: true, replies: { roblox_status: { supported: true, installed: true, ready: true, running: true } } }),
      state('Zalogowano, brak sesji', 'Zalogowano jako studio', { linked: true, mcp: ['roblox'], replies: { roblox_status: { supported: true, installed: true, ready: true, running: true, account: 'studio' } } }),
      state('Studio bez gry', 'Otwórz grę w Studio', { linked: true, mcp: ['roblox'], replies: { roblox_status: { supported: true, installed: true, ready: true, running: true, account: 'studio' }, editor_check: [''] } }),
      ...editing('roblox', { roblox_status: { supported: true, installed: true, ready: true, running: true, account: 'studio' } }, 'Farma.rbxl', 'Łączę…'),
    ],
  }),
  service({
    key: 'firebase', title: 'Firebase', card: 'firebase', server: { name: 'firebase', target: npx('firebase-tools@latest', 'mcp'), auto: true },
    base: { firebase_status: { loggedIn: false, connected: false }, firebase_projects: [{ id: 'studio-demo', name: 'Pracownia' }, { id: 'portfolio-demo', name: 'portfolio-demo' }] },
    after: { firebase_login: { firebase_status: firebase }, firebase_select: { firebase_status: { ...firebase, connected: true, project: 'studio-demo' } } },
    states: [
      state('Sprawdzanie logowania', 'Sprawdzam logowanie', { replies: { firebase_status: wait } }),
      signIn(),
      state('Czekanie na przeglądarkę', browserLogin, { can: ['Otwórz ponownie'], replies: { firebase_login: wait }, steps: ['Zaloguj'] }),
      state('Błąd logowania', ['Logowanie nie wyszło', denied], { can: ['Zaloguj'], replies: { firebase_login: fail(denied) }, steps: ['Zaloguj'] }),
      state('Wczytywanie projektów', 'Wczytuję projekty', { replies: { firebase_status: firebase, firebase_projects: wait } }),
      state('Wybór projektu', 'Wybierz projekt', { can: ['Inne konto'], replies: { firebase_status: firebase } }),
      state('Zakładanie projektu', ['Albo nowy projekt', 'Google zakłada projekt'], { has: working, replies: { firebase_status: firebase, firebase_create: wait }, steps: [{ fill: 'Nazwa projektu', value: 'Sklep' }, 'Utwórz'] }),
      state('Błąd zakładania', 'Zaakceptuj regulamin', { can: ['Utwórz'], replies: { firebase_status: firebase, firebase_create: fail('Zaakceptuj regulamin w konsoli.') }, steps: [{ fill: 'Nazwa projektu', value: 'Sklep' }, 'Utwórz'] }),
      state('Założono projekt', ['Sklep (nowy-projekt-1a2b3)', 'Dostęp agentówWłączony'], { can: ['Wyłącz'], not: 'nowy projekt', replies: { firebase_status: firebase }, steps: [{ fill: 'Nazwa projektu', value: 'Sklep' }, 'Utwórz'] }),
      state('Brak projektów', 'Nowy projekt', { not: 'Wybierz projekt', replies: { firebase_status: firebase, firebase_projects: [] } }),
      state('Błąd wczytywania projektów', offline, { can: ['Ponów'], replies: { firebase_status: firebase, firebase_projects: fail(offline) } }),
      state('Połączono, MCP włączone', ['Pracownia (studio-demo)', 'Dostęp agentówWłączony'], { can: ['Wyłącz'], linked: true, replies: { firebase_status: { ...firebase, connected: true, project: 'studio-demo' } } }),
      state('Połączono, MCP wyłączone', 'Dostęp agentówWyłączony', { can: ['Włącz'], linked: true, mcp: ['!firebase'], replies: { firebase_status: { ...firebase, connected: true, project: 'studio-demo' } } }),
      state('Sprawdzanie projektu', 'Sprawdzam projekt', { linked: true, replies: { firebase_status: ready, firebase_setup: wait } }),
      state('Błąd sprawdzania projektu', offline, { can: ['Ponów'], linked: true, replies: { firebase_status: ready, firebase_setup: fail(offline) } }),
      state('Pusty projekt', ['Projekt połączony. Brakuje aplikacji internetowej i bazy Firestore.', 'Daje stronie ustawienia Firebase', 'Wybierz region', 'Najpierw utwórz aplikację', 'Najpierw utwórz bazę'], { can: ['Utwórz'], linked: true, replies: { firebase_status: ready } }),
      state('Tworzenie aplikacji', 'Aplikacja internetowa', { has: working, linked: true, replies: { firebase_status: ready, firebase_prepare: wait }, steps: ['Utwórz'] }),
      state('Aplikacja i baza gotowe', ['Aplikacja zarejestrowana. Baza Firestore istnieje.', 'Warszawa (europe-central2)', 'Plik z projektu zastąpi obecne reguły'], { can: ['Włącz', 'Wgraj'], linked: true, replies: { firebase_status: ready, firebase_setup: made } }),
      state('Reguły wgrane', 'Reguły bazyWgrane', { can: ['Wgraj ponownie'], linked: true, replies: { firebase_status: ready, firebase_setup: made }, steps: ['Wgraj'] }),
      state('Logowanie Google włączone', 'dodaj localhost', { linked: true, replies: { firebase_status: ready, firebase_setup: made }, steps: ['Włącz'] }),
      state('Błąd wgrywania reguł', offline, { can: ['Wgraj'], linked: true, replies: { firebase_status: ready, firebase_setup: made, firebase_prepare: fail(offline) }, steps: ['Wgraj'] }),
      state('Projekt spoza konta', 'To konto nie widzi tego projektu', { linked: true, replies: { firebase_status: { ...firebase, connected: true, project: 'inny-projekt' } } }),
      broken('Błąd wczytywania', { replies: { firebase_status: fail(offline) } }),
    ],
  }),
  // These have no card in the app: only a tile with a switch, or a link to instructions.
  service({ key: 'figma', title: 'Figma', found: true, server: { name: 'figma', target: 'http://127.0.0.1:3845/mcp', auto: true } }),
  service({ key: 'shopify', title: 'Shopify', found: true, server: { name: 'shopify', target: npx('@shopify/dev-mcp@latest'), auto: true } }),
  service({ key: 'shadcn', title: 'shadcn/ui', server: { name: 'shadcn', target: npx('shadcn@latest', 'mcp') } }),
  service({ key: 'context7', title: 'Context7', server: { name: 'context7', target: 'https://mcp.context7.com/mcp', builtin: true } }),
  service({ key: 'browser', title: 'Przeglądarka', server: { name: 'browser', target: npx('@playwright/mcp@latest', '--isolated'), builtin: true } }),
  service({ key: 'own', title: 'Własny serwer', tile: 'moje-api', found: true, server: { name: 'moje-api', target: 'node server.js', own: true } }),
];
