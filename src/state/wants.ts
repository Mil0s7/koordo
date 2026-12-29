import { t } from '../i18n.ts';
import { titles_ } from './services.ts';
import type { Login } from './types.ts';

/** Skąd ma być obraz z menu „+” → „Wygeneruj obraz”. */
export type ImageSource = 'codex' | 'higgsfield' | 'forgegui';
const IMAGE = /^\s*(?:Generate an image|Wygeneruj obraz|Genera una imagen)(?: \((Higgsfield|ForgeGUI)\))?:\s*/i;
export const imageSource = (text: string): ImageSource | undefined => {
  const found = IMAGE.exec(text);
  return found ? ((found[1]?.toLowerCase() ?? 'codex') as ImageSource) : undefined;
};
/** Początek wiadomości wybrany w menu; to, co już wpisane, zostaje opisem obrazu. */
export const imageRequest = (source: ImageSource, draft: string) =>
  `${t('Generate an image', 'Wygeneruj obraz', 'Genera una imagen')}${source === 'codex' ? '' : ` (${titles_([source])})`}: ${draft.replace(IMAGE, '')}`;

export const logins = (text: string): Login[] => {
  // „Wygeneruj obraz: logo dla Stripe” to opis obrazu, a nie prośba o połączenie
  const source = imageSource(text);
  return source ? (source === 'codex' ? [] : [source]) : named_(text);
};
const named_ = (text: string): Login[] =>
  ([['supabase', wantsSupabase], ['resend', wantsResend], ['stripe', wantsStripe], ['magic', wantsMagic], ['neon', wantsNeon], ['forgegui', wantsForgegui], ['higgsfield', wantsHiggsfield], ['gcloud', wantsGoogleCloud]] as const).filter(([, wants]) => wants(text)).map(([service]) => service);

/** Dopisek dla agenta: co jest połączone, a z czego użytkownik zrezygnował. */
export function withLogins(text: string, linked: Login[], skipped: Login[] = []): string {
  const parts = [
    linked.length ? t(`${titles_(linked)}: connected through the app, you already have its MCP tools (server: ${linked.join(', ')}). Use them. No API key, environment variable or MCP config file is needed, so do not ask for one or create one.`, `${titles_(linked)}: połączone przez program, masz już narzędzia MCP (serwer: ${linked.join(', ')}). Używaj ich. Klucz API, zmienna środowiskowa ani plik z konfiguracją MCP nie są potrzebne, więc o nie nie proś i ich nie twórz.`, `${titles_(linked)}: conectado mediante la app, ya tienes sus herramientas MCP (servidor: ${linked.join(', ')}). Úsalas. No hace falta clave API, variable de entorno ni archivo de configuración MCP, así que no los pidas ni los crees.`) : '',
    skipped.length ? t(`${titles_(skipped)}: the user chose to continue without connecting it. You do not have its tools; do the rest and do not ask for an API key.`, `${titles_(skipped)}: użytkownik kontynuuje bez połączenia. Nie masz narzędzi tej usługi; zrób resztę i nie proś o klucz API.`, `${titles_(skipped)}: el usuario continúa sin conectarlo. No tienes sus herramientas; haz el resto y no pidas una clave API.`) : '',
  ].filter(Boolean);
  return parts.length ? `${text}\n\n[koordo: ${parts.join(' ')}]` : text;
}

const RUN = [
  /\b(wlacz(ysz|yc|yl|yla|ymy|cie)?|(odpal|uruchom)(isz|ic|il|ila|imy|cie)?)(\s+(mi|nam|ten|ta|nasz|nasza|moj|moja|juz|prosze|teraz))*\s+(projekt|projekcik|strone|stronke|serwer|aplikacje|apke|appke|gre|gierke)\b/,
  /\b(run|start|launch|spin up)(\s+(me|us|the|this|our|my|up|please|now))*\s+(project|website|site|page|server|app|game)\b/,
];

/** Czy w wiadomości jest prośba o włączenie projektu. Wtedy koordo włącza serwer sam. */
export function wantsRun(text: string): boolean {
  const t = plain(text);
  return RUN.some((r) => r.test(t)) && !/\b(nie|jak|czemu|dlaczego|decyzja|not|don't|dont|how|why|decision)\b/.test(t);
}

// pytanie o zdanie to nie prośba
const OPINION = /\b(czy (uwazasz|myslisz|sadzisz|dobrze|warto|lepiej)|dlaczego|do you think|should (i|we)|is it (ok|good|better)|why|crees que|deberia|deberiamos|es mejor|por que)\b/;

// pytanie o wyjaśnienie to też nie prośba
const EXPLAIN = /\b(jak (dziala|dzialaja|sie)|co to|czym (jest|sa)|wyjasnij|porownaj|roznica|what is|how (does|do)|explain|compare|difference|como funciona|que es|explica|compara|diferencia)\b/;

// W vibe codingu mówi się na wiele sposobów: „odpal”, „postaw”, „podepnij”, „zrób”. Karta tylko proponuje i nic nie robi bez Twojego kliknięcia,
// więc lepiej otworzyć ją o raz za dużo: prośbą jest wszystko, co wymienia usługę i nie jest pytaniem o opinię ani wyjaśnienie.
const ACTION = /\b(zalog|podlacz|podepn|polacz|pocz|dodac|dodaj|dodasz|dopisz|zaloz|stworz|utworz|zrob|nowy|nowego|nowym|postaw|odpal|wlacz|skonfiguruj|ustaw|zintegruj|integr|uzyj|wrzu|wdroz|opublikuj|hostuj|wyslij|wypch|wypush|push|upload|login|logow|connect|link|hook|wire|set ?up|spin|create|deploy|publish|host|put|send|integrate|enable|log ?in|sign ?in|conect|crea|sube|subir|despleg|despliega|publica|inicia|anade|anadir|configura|activa|envia|usa|(new|add|use|make|init|start)\b)/;

/** Odległość z zamianą sąsiednich liter, więc „suapabse” jest o 2 od „supabase”. */
function typos(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

// przy literówkach („suapabse”, „cloudfalre”, „gihtub”) nazwa usługi nadal jest nazwą usługi
// …a odmiana („z GitHubem”, „na Vercelu”, „w Supabasie”) nadal jest tą samą usługą
const ENDING = /(a|u|y|e|em|ie|owi|om|ach|ami)$/;
const isName = (word: string, service: string) => [word, word.replace(ENDING, '')].some((w) => typos(w, service) <= (service.length > 7 ? 2 : 1));
const named = (m: string, service: string) => (m.match(/[a-z]+/g) ?? []).some((word) => isName(word, service));

// „pdolacz”, „zalogju”, „conect”: literówka w prośbie o połączenie nadal jest prośbą
const CONNECT = ['podlacz', 'polacz', 'podepnij', 'zaloguj', 'connect', 'conecta'];
const acts = (m: string) => ACTION.test(m) || (m.match(/[a-z]+/g) ?? []).some((word) => CONNECT.some((verb) => typos(word, verb) <= 1));

// „dodaj logo Stripe na stronę” mówi o wyglądzie strony, nie o koncie
const SHOWN = /\b(logo|loga|logos|logotyp\w*|logotip\w*|ikon\w*|icons?|iconos?|badges?|marquee|stopk\w*|footer|readme|integrations? page|stron\w* integracji)\b|\/integrations\b/;

// …chyba że prosisz wprost o konto albo wdrożenie, albo usługa jest celem („wrzuć nowe logo na GitHuba”)
const ACCOUNT = /\b(zalog|podlacz|podepn|polacz|zintegruj|logowa|login|log ?in|sign ?in|connect|conect|integrate|wdroz|wypch|wypush|push|deploy|despleg|despliega|opublikuj|publish|publica|hostuj)/;
const isTarget = (m: string, service: string) => [...m.matchAll(/\b(?:na|to|on|en|a) ([a-z]+)/g)].some(([, word]) => isName(word, service));

// odpowiedź na pytanie agenta niesie całe pytanie (answerIn w send.ts), a to są jego słowa, nie Twoje
const DECISION = /\b(?:decision on|decyzja w sprawie|decision sobre) [“„]([^]*)”: ([^]*)$/;
const REFUSAL = /^(nie|no|not|don't|dont)\b/;

const wants = (service: string, text: string): boolean => {
  const m = plain(text);
  const [, question, answer] = m.match(DECISION) ?? [];
  // pytanie liczy się tylko, gdy proponuje połączenie albo wdrożenie („Wdrożyć na Netlify?”), a Ty nie odmawiasz
  if (answer !== undefined && (REFUSAL.test(answer) || !(ACCOUNT.test(question) || isTarget(question, service)))) return wants(service, answer);
  return !OPINION.test(m) && !EXPLAIN.test(m) && named(m, service) && acts(m) && (!SHOWN.test(m) || ACCOUNT.test(m) || isTarget(m, service));
};

/** Prośba o wysłanie projektu na GitHuba. Otwiera tylko kartę; wysyła dopiero Twoje kliknięcie. */
export const wantsGithub = (text: string) => wants('github', text);
export const wantsGitlab = (text: string) => wants('gitlab', text);

/** Prośba o wrzucenie na Cloudflare albo zalogowanie. Otwiera tylko kartę; wdraża dopiero Twoje kliknięcie. */
export const wantsGoogleCloud = (text: string) => {
  const request = text.replace(/\b(?:google\s*cloud|gcloud|gcp)\b/gi, 'googlecloud');
  return /\bgooglecloud\b/i.test(request) && wants('googlecloud', request);
};
export const wantsCloud = (text: string) => wants('cloudflare', text);

/** Prośba o wrzucenie na Vercel albo zalogowanie. Otwiera tylko kartę; wdraża dopiero Twoje kliknięcie. */
export const wantsVercel = (text: string) => wants('vercel', text);

/** Prośba o wrzucenie na Netlify albo zalogowanie. Otwiera tylko kartę; wdraża dopiero Twoje kliknięcie. */
export const wantsNetlify = (text: string) => wants('netlify', text);

/** Prośba o wrzucenie na Railway albo zalogowanie. Otwiera tylko kartę; wdraża dopiero Twoje kliknięcie. */
export const wantsRailway = (text: string) => wants('railway', text);

/** Prośba o połączenie z Supabase, zalogowanie albo nowy projekt. Otwiera tylko kartę; konto i projekt wybierasz Ty. */
export const wantsSupabase = (text: string) => wants('supabase', text);

/** Prośba o podłączenie Resend. Otwiera tylko kartę; logujesz się Ty. */
export const wantsResend = (text: string) => wants('resend', text);

/** Prośba o wysyłanie maili logowania. O tym, czy projekt ma Supabase, decyduje dopiero program (send.ts). */
export const wantsMail = (text: string) => {
  const m = plain(text);
  const sends = /\b(wysyl|docho|przycho|wlacz|ustaw|skonfig|dodaj|podlacz|napraw|send|arriv|receiv|turn on|enable|set ?up|configur|fix|add|envi|lleg|activ|arregl)/.test(m);
  const mail = /\bsmtp\b/.test(m) || (/\b(e-?)?(mail|correo)/.test(m) && /\b(potwierdz|logowan|rejestrac|supabase|confirm|verif|sign ?(in|up)|auth|registr)/.test(m));
  // „połącz resend z supabase” to też ta prośba, nawet bez słowa o mailach
  return (((sends || acts(m)) && mail) || (wantsResend(text) && wantsSupabase(text))) && !OPINION.test(m) && !EXPLAIN.test(m);
};

/** Agent zaczął sam ustawiać domenę do wysyłania; od tego miejsca prowadzą kroki na karcie. */
export const mailStep = (step: string) => /(^|_)resend: (create-domain|get-domain-connect-link|verify-domain)\b/.test(step);

/** Dopisek dla agenta, gdy na czacie stoi karta z krokami. */
export const withMail = (text: string) =>
  `${text}\n\n[koordo: ${t(
    'The app has just shown the Supabase card in this chat with numbered steps for sign-in e-mails: Resend account, domain, DNS records, turning on SMTP in Supabase. The user does it there. Do NOT add a domain, create a Resend API key or ask for one, and do not repeat the steps; point to the card and do the rest of the task.',
    'Program właśnie pokazał w tym czacie kartę Supabase z numerowanymi krokami wysyłania maili logowania: konto Resend, domena, rekordy DNS, włączenie SMTP w Supabase. Robi to na niej użytkownik. NIE dodawaj domeny, NIE twórz klucza API Resend ani o niego nie proś i nie powtarzaj kroków; wskaż kartę i zrób resztę zadania.',
    'La app acaba de mostrar en este chat la tarjeta de Supabase con pasos numerados para los correos de acceso: cuenta de Resend, dominio, registros DNS y activar SMTP en Supabase. Lo hace el usuario allí. NO añadas un dominio, NO crees ni pidas una clave API de Resend y no repitas los pasos; señala la tarjeta y haz el resto de la tarea.',
  )}]`;

/** Logowanie użytkowników strony przez konto w innej usłudze. */
export type Social = 'github' | 'google' | 'gitlab' | 'discord';
export const SOCIALS: Record<Social, string> = { github: 'GitHub', google: 'Google', gitlab: 'GitLab', discord: 'Discord' };
const SITE = '(github|google|gitlab|discord)\\w*';
const VIA = '(?:przez|via|with|using|con|z|kontem|za pomoca)';
const SOCIAL = new RegExp([
  // „zalogować się przez githuba”, „sign in with Google and GitHub”
  `\\b(?:logowa\\w*|loguj\\w*|zalog\\w*|rejestr\\w*|log(?:ging)? ?in|sign(?:ing)?[ -]?(?:in|up)|oauth|registr\\w*|acceso|inici\\w* (?:de )?sesion)(?: [a-z]+){0,3}? ${VIA} (?:konto )?${SITE}(?:(?:,| i| oraz| lub| and| or| y| o)+ (?:${VIA} )?${SITE})*`,
  // „logowanie google”, „github login”
  `\\b(?:logowani\\w*|rejestracj\\w*|oauth|sign[ -]?in) ${SITE}(?:(?:,| i| oraz| and| y)+ ${SITE})*`,
  `\\b${SITE} (?:login|logowani\\w*|oauth|sign[ -]?in)\\b`,
].join('|'), 'g');

/** Prośba o logowanie przez GitHub albo Google na stronie. O tym, czy projekt ma Supabase, decyduje dopiero program (send.ts). */
export const wantsSocial = (text: string): Social[] => {
  const all = plain(text);
  const m = all.match(DECISION)?.[2] ?? all;
  if (OPINION.test(m) || EXPLAIN.test(m)) return [];
  const found = (m.match(SOCIAL) ?? []).join(' ');
  return (Object.keys(SOCIALS) as Social[]).filter((site) => found.includes(site));
};
export const withoutSocial = (text: string) => plain(text).replace(SOCIAL, ' ');

/** Dopisek dla agenta, gdy na czacie stoi karta z krokami logowania. */
export const withSocial = (text: string, social: Social[]) => {
  const names = social.map((site) => SOCIALS[site]).join(', ');
  return `${text}\n\n[koordo: ${t(
    `The app has just shown the Supabase card in this chat. It says whether sign-in with ${names} is on in Supabase and has steps to turn it on: create the app at the provider, paste Client ID and Client Secret. The user does it there. Do NOT ask for these keys and do not repeat the steps; point to the card and do the rest: the code of the site, or the cause if sign-in is already on and still fails.`,
    `Program właśnie pokazał w tym czacie kartę Supabase. Widać na niej, czy logowanie przez ${names} jest włączone w Supabase, i są kroki włączenia: aplikacja u dostawcy, wklejenie Client ID i Client Secret. Robi to na niej użytkownik. NIE proś o te klucze i nie powtarzaj kroków; wskaż kartę i zrób resztę: kod strony albo przyczynę, jeśli logowanie jest już włączone i dalej nie działa.`,
    `La app acaba de mostrar la tarjeta de Supabase en este chat. Indica si el acceso con ${names} está activado en Supabase y tiene los pasos para activarlo: crear la aplicación en el proveedor y pegar Client ID y Client Secret. Lo hace el usuario allí. NO pidas esas claves y no repitas los pasos; señala la tarjeta y haz el resto: el código del sitio, o la causa si el acceso ya está activado y sigue fallando.`,
  )}]`;
};

/** Prośba o podłączenie Stripe. Bez poprawiania literówek, bo „strip” i „strike” to zwykłe słowa w rozmowie o kodzie. */
/** Prośba o 21st.dev; nazwa z cyframi, więc zamieniamy ją na słowo, które nie pada w zwykłej rozmowie. */
export const wantsNeon = (text: string) => wants('neon', text);

export const wantsHiggsfield = (text: string) => wants('higgsfield', text);

/** Prośba o podłączenie ForgeGUI, pisane też „Forge GUI”. */
export const wantsForgegui = (text: string) => wants('forgegui', text.replace(/\bforge[ -]gui/gi, 'forgegui'));

// „zbuduj stronę z 21st.dev” to też prośba; tylko tutaj, bo „the vercel build failed” nią nie jest
const BUILD = /\b(zbuduj|zbudowa|buduj|uzyc|uzywaj|uzywajac|wykorzyst|build|using|construye|usando)/;

/** „21dst.dev” to też 21st.dev. */
export const wantsMagic = (text: string) => {
  const named = text.replace(/\b21[dst]{2,3}\.dev\b/gi, BUILD.test(plain(text)) ? 'use twentyfirst' : 'twentyfirst').replace(/\b21st\b/gi, 'twentyfirst');
  return named !== text && wants('twentyfirst', named);
};
export const wantsStripe = (text: string) => /\bstripe(m|em)?\b/i.test(text) && wants('stripe', text);

/** Gdy usługa jest już połączona, karta przydaje się tylko do logowania, łączenia i zmiany projektu. */
export const aboutConnection = (text: string) =>
  /\b(zalog|wylog|podlacz|podepn|polacz|rozlacz|odlacz|connect|disconnect|log ?(in|out)|sign ?(in|out)|conecta|desconecta|(iniciar?|cerrar|cierra) sesion)|\b(zmien|nowy|zaloz|stworz|utworz|new|change|switch|create|nuevo|cambia|crea)\w*( \w+)? (projekt|project|klucz|key|proyecto|clave)/.test(plain(text));

/** Gdy czegoś brakuje, otwiera się tylko karta tego, czego brakuje: „utwórz projekt w Google Cloud i ustaw Supabase” nie mówi o połączeniu Supabase. */
export const opensCard = (service: Login, missing: Login[], text: string) => (missing.length ? missing.includes(service) : aboutConnection(text));

/** Sama prośba, bez drugiego zadania: agent nie jest potrzebny. */
export function onlyRun(text: string): boolean {
  const t = plain(text);
  return wantsRun(text) && t.split(/\s+/).length <= 12 && !/\b(i|oraz|potem|pozniej|ale|jesli|zeby|and|then|but|if|so)\b/.test(t);
}

/** „@Nazwa treść” kieruje wiadomość do tego agenta; dłuższa nazwa wygrywa („Claude 2” przed „Claude”). */
export function addressee(agents: { name: string }[], text: string): { to?: string; text: string } {
  const lead = [...agents].sort((a, b) => b.name.length - a.name.length).find((a) => text.toLowerCase().startsWith(`@${a.name.toLowerCase()} `));
  return lead ? { to: lead.name, text: text.slice(lead.name.length + 2).trim() } : { text };
}

export const plain = (text: string) => text.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/\p{M}/gu, '');
