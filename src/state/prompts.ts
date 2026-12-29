import { t } from '../i18n.ts';
import { reopened } from './answers.ts';
import { folderKey } from './folders.ts';
import { mentionedFolders, withImages, withReply } from './posts.ts';
import { guardianOf, isRole } from './team.ts';
import { type Agent, type Config, type Job, type Order, type Project, type Reply, engineOf } from './types.ts';
import { imageSource, plain, wantsCloud, wantsForgegui, wantsGithub, wantsGitlab, wantsHiggsfield, wantsMagic, wantsNeon, wantsNetlify, wantsRailway, wantsResend, wantsStripe, wantsSupabase, wantsVercel } from './wants.ts';

/**
 * Wiadomość dla agenta. Gdy mowa o włączaniu projektu, przypominamy tuż przy niej, kto włącza serwer:
 * w dłuższej rozmowie agent powtarza to, co robił wcześniej, mimo instrukcji systemowej.
 */
/** Karta usługi pokazana właśnie w czacie: agent ma wskazać ją, a nie zgadywać zakładki, kafelki MCP czy wygląd strony. */
const onCard = (site: string, steps: string) =>
  t(
    `The app has just shown the ${site} card in this chat under the user's message${steps ? `: ${steps}` : ''}. That card is the only place to do it: there is no separate ${site} tab, MCP setting, tile or 'Connect account' button, so do not describe any and do not guess what the website shows; tell the user to use that card. If they do not see it, tell them to write 'connect ${site}'.`,
    `Program właśnie pokazał kartę ${site} w tym czacie pod wiadomością użytkownika${steps ? `: ${steps}` : ''}. Tylko na niej się to robi: nie ma osobnej zakładki ${site}, ustawień MCP, kafelka ani przycisku „Połącz konto”, więc ich nie opisuj i nie zgaduj, co pokazuje strona; powiedz, żeby użył tej karty. Jeśli jej nie widzi, niech napisze „połącz ${site}”.`,
    `La app acaba de mostrar la tarjeta de ${site} en este chat bajo el mensaje del usuario${steps ? `: ${steps}` : ''}. Solo se hace en esa tarjeta: no hay pestaña de ${site}, ajustes de MCP, mosaico ni botón «Conectar cuenta» aparte, así que no describas ninguno ni adivines lo que muestra la web; dile que use esa tarjeta. Si no la ve, que escriba «conecta ${site}».`,
  );

export function forAgent(text: string): string {
  // o połączeniu już napisaliśmy (withLogins), a wskazówka o karcie temu by przeczyła
  if (text.includes('\n\n[koordo: ')) return text;
  const source = imageSource(text);
  if (source)
    return source !== 'codex' ? text : `${text}\n\n[koordo: ${t(
      'use your built-in image generation tool; do not draw it with code or SVG. Copy the finished file into the project folder, where the project keeps images, and show it in your reply. Change nothing else in the project unless the user asks.',
      'użyj swojego wbudowanego narzędzia do generowania obrazów; nie rysuj kodem ani SVG. Gotowy plik skopiuj do folderu projektu, tam gdzie projekt trzyma obrazy, i pokaż go w odpowiedzi. Nie zmieniaj w projekcie nic więcej, chyba że użytkownik o to prosi.',
      'usa tu herramienta integrada de generación de imágenes; no la dibujes con código ni SVG. Copia el archivo terminado a la carpeta del proyecto, donde el proyecto guarda las imágenes, y muéstralo en tu respuesta. No cambies nada más en el proyecto salvo que el usuario lo pida.',
    )}]`;
  const m = plain(text);
  if ((wantsGithub(text) || wantsGitlab(text)) && !wantsCloud(text)) {
    const site = wantsGithub(text) ? 'GitHub' : 'GitLab';
    const push = t(
      `do NOT commit, push or create the repository yourself. The user does it with the ${site} card, which the app has just shown in this chat under their message: it offers Install for a missing program, Sign in with a one-time code, then Send. There is no separate ${site} tab or 'Connect account' button, so do not describe any; if the user does not see the card, tell them to write 'send the project to ${site}'. Only help with files if they are needed, such as .gitignore or README.`,
      `NIE commituj, NIE wypychaj i NIE zakładaj repozytorium sam. Robi to użytkownik na karcie ${site}, którą program właśnie pokazał w tym czacie pod jego wiadomością: ma „Zainstaluj” przy brakującym programie, „Zaloguj” z jednorazowym kodem, a potem „Wyślij”. Nie ma osobnej zakładki ${site} ani przycisku „Połącz konto”, więc ich nie opisuj; jeśli użytkownik nie widzi karty, niech napisze „wrzuć projekt na ${site}”. Pomóż tylko z plikami, jeśli trzeba, np. .gitignore albo README.`, `NO hagas commit, push ni crees el repositorio tú mismo. Lo hace el usuario con la tarjeta de ${site} que la app acaba de mostrar en este chat bajo su mensaje: ofrece Instalar si falta un programa, Iniciar sesión con un código de un solo uso y luego Enviar. No hay una pestaña de ${site} ni un botón «Conectar cuenta», así que no los describas; si el usuario no ve la tarjeta, que escriba «sube el proyecto a ${site}». Ayuda solo con los archivos si hacen falta, como .gitignore o README.`,
    );
    return `${text}\n\n[koordo: ${push}]`;
  }
  if (wantsResend(text)) {
    const resend = t(
      'do NOT ask for a Resend API key and do not sign in yourself. The user signs in with the button in the Resend card of the app. Once connected you have the resend tools. Never send an e-mail to anyone without their permission. When DNS records need approval, the user does it on the Resend card and the app resumes you by itself once they work, so do not ask them to write back.',
      'NIE proś o klucz API Resend i nie loguj się sam. Użytkownik loguje się przyciskiem na karcie Resend w programie. Po połączeniu masz narzędzia resend. Bez jego zgody nie wysyłaj do nikogo e-maila. Gdy rekordy DNS wymagają zatwierdzenia, użytkownik robi to na karcie Resend, a program sam Cię wznowi, gdy zadziałają, więc nie proś go o odpisanie.', 'NO pidas una clave de API de Resend ni inicies sesión tú mismo. El usuario inicia sesión con el botón de la tarjeta de Resend de la app. Una vez conectado tienes las herramientas de resend. Nunca envíes un correo a nadie sin su permiso. Si hay que aprobar registros DNS, el usuario lo hace en la tarjeta de Resend y la app te reanuda sola cuando funcionen, así que no le pidas que te responda.',
    );
    return `${text}\n\n[koordo: ${resend} ${onCard('Resend', '')}]`;
  }
  if (wantsNeon(text)) {
    const neon = t(
      'do NOT ask for a Neon API key or connection string and do not sign in yourself. The user signs in with the Neon card of the app. Once connected you have the neon tools (projects, database branches, SQL, migrations): use them instead of asking the user to paste SQL. Put the connection string only in .env, never in code.',
      'NIE proś o klucz API Neon ani connection string i nie loguj się sam. Użytkownik loguje się na karcie Neon w programie. Po połączeniu masz narzędzia neon (projekty, gałęzie bazy, SQL, migracje): używaj ich zamiast prosić o wklejanie SQL. Connection string wpisuj tylko do .env, nigdy do kodu.',
      'NO pidas una clave API de Neon ni la cadena de conexión y no inicies sesión tú. El usuario inicia sesión en la tarjeta de Neon de la app. Una vez conectado tienes las herramientas neon (proyectos, ramas de base de datos, SQL, migraciones): úsalas en lugar de pedir que pegue SQL. La cadena de conexión va solo en .env, nunca en el código.',
    );
    return `${text}\n\n[koordo: ${neon} ${onCard('Neon', '')}]`;
  }
  if (wantsHiggsfield(text)) {
    const higgsfield = t(
      'do NOT ask for a Higgsfield API key and do not sign in yourself. The user signs in and turns on agent access in the Higgsfield card of the app. Then you have the higgsfield tools.',
      'NIE proś o klucz API Higgsfield i nie loguj się sam. Użytkownik loguje się i włącza dostęp agentów na karcie Higgsfield w programie. Potem masz narzędzia higgsfield.',
      'NO pidas una clave API de Higgsfield ni inicies sesión tú. El usuario inicia sesión y activa el acceso de los agentes en la tarjeta de Higgsfield de la app. Después tienes las herramientas higgsfield.',
    );
    return `${text}\n\n[koordo: ${higgsfield} ${onCard('Higgsfield', '')}]`;
  }
  if (wantsForgegui(text)) {
    const forge = t(
      'do NOT ask for a ForgeGUI key in the chat. The user creates it on the ForgeGUI site and pastes it only into the ForgeGUI card of the app. Once connected you have the forgegui tools. Do not install the ForgeGUI plugin.',
      'NIE proś o klucz ForgeGUI w czacie. Użytkownik tworzy go na stronie ForgeGUI i wkleja tylko na karcie ForgeGUI w programie. Po połączeniu masz narzędzia forgegui. Nie instaluj wtyczki ForgeGUI.',
      'NO pidas la clave de ForgeGUI en el chat. El usuario la crea en la web de ForgeGUI y la pega solo en la tarjeta de ForgeGUI de la app. Una vez conectado tienes las herramientas forgegui. No instales el plugin de ForgeGUI.',
    );
    return `${text}\n\n[koordo: ${forge} ${onCard('ForgeGUI', '')}]`;
  }
  if (wantsMagic(text)) {
    const magic = t(
      'do NOT ask for a 21st.dev API key and do not sign in yourself. The user signs in with the button in the 21st.dev card of the app. Once connected you have the magic tools (find, show, create, check). Getting component code and generating count against the user\'s 21st.dev limit, so search first and fetch only what you use.',
      'NIE proś o klucz API 21st.dev i nie loguj się sam. Użytkownik loguje się przyciskiem na karcie 21st.dev w programie. Po połączeniu masz narzędzia magic (find, show, create, check). Pobranie kodu komponentu i generowanie liczą się do limitu konta 21st.dev, więc najpierw szukaj, a pobieraj tylko to, czego użyjesz.',
      'NO pidas una clave API de 21st.dev ni inicies sesión tú. El usuario inicia sesión con el botón de la tarjeta de 21st.dev en la aplicación. Una vez conectado tienes las herramientas magic (find, show, create, check). Obtener el código de un componente y generar cuentan para el límite de la cuenta de 21st.dev, así que busca primero y descarga solo lo que uses.',
    );
    return `${text}\n\n[koordo: ${magic} ${onCard('21st.dev', '')}]`;
  }
  if (wantsStripe(text)) {
    const stripe = t(
      'do NOT ask for a Stripe secret key and do not sign in yourself. The user signs in with the button in the Stripe card of the app. Once connected you have the stripe tools. Work in a sandbox. Never move money, make a refund, cancel a subscription or change anything in live mode without the user\'s explicit permission.',
      'NIE proś o tajny klucz Stripe i nie loguj się sam. Użytkownik loguje się przyciskiem na karcie Stripe w programie. Po połączeniu masz narzędzia stripe. Pracuj w piaskownicy (sandbox). Bez wyraźnej zgody użytkownika nie przelewaj pieniędzy, nie rób zwrotów, nie anuluj subskrypcji i nie zmieniaj niczego w trybie live.', 'NO pidas una clave secreta de Stripe ni inicies sesión tú mismo. El usuario inicia sesión con el botón de la tarjeta de Stripe de la app. Una vez conectado tienes las herramientas de stripe. Trabaja en un entorno de prueba (sandbox). Sin permiso explícito del usuario, no muevas dinero, no hagas reembolsos, no canceles suscripciones ni cambies nada en modo live.',
    );
    return `${text}\n\n[koordo: ${stripe} ${onCard('Stripe', '')}]`;
  }
  if (wantsSupabase(text)) {
    const supabase = t(
      'do NOT sign in, link or create a Supabase project yourself. The user does it with the Supabase card of the app. Once a project is linked you do have the supabase tools for it (queries, migrations, logs): use them instead of asking the user to paste SQL.',
      'NIE loguj się, NIE łącz i NIE zakładaj projektu Supabase sam. Robi to użytkownik na karcie Supabase w programie. Gdy projekt jest połączony, masz do niego narzędzia supabase (zapytania, migracje, logi): używaj ich zamiast prosić użytkownika o wklejanie SQL.', 'NO inicies sesión, vincules ni crees un proyecto de Supabase tú mismo. Lo hace el usuario con la tarjeta de Supabase de la app. Cuando haya un proyecto vinculado tendrás las herramientas de supabase para él (consultas, migraciones, registros): úsalas en lugar de pedir al usuario que pegue SQL.',
    );
    return `${text}

[koordo: ${supabase} ${onCard('Supabase', t('Sign in opens the browser, the user copies the code shown there into the Code field and clicks Confirm, then picks an existing project or creates a new one on the card', 'Zaloguj otwiera przeglądarkę, użytkownik przepisuje pokazany tam kod do pola Kod i klika Potwierdź, a potem na karcie wybiera istniejący projekt albo zakłada nowy', 'Iniciar sesión abre el navegador, el usuario copia el código que aparece allí en el campo Código y pulsa Confirmar, y luego elige un proyecto existente o crea uno nuevo en la tarjeta'))}]`;
  }
  if (wantsRailway(text)) {
    const railway = t(
      'do NOT sign in or deploy yourself and do not run the railway CLI. The user signs in and deploys with the buttons in the Railway card of the app.',
      'NIE loguj się, NIE wdrażaj sam i nie uruchamiaj CLI railway. Użytkownik loguje się i wdraża przyciskami na karcie Railway w programie.', 'NO inicies sesión ni despliegues tú mismo y no ejecutes la CLI de railway. El usuario inicia sesión y despliega con los botones de la tarjeta de Railway de la app.',
    );
    return `${text}\n\n[koordo: ${railway} ${onCard('Railway', '')}]`;
  }
  if (wantsNetlify(text)) {
    const netlify = t(
      'do NOT sign in or deploy yourself and do not run the netlify CLI. The user signs in and deploys with the buttons in the Netlify card of the app.',
      'NIE loguj się, NIE wdrażaj sam i nie uruchamiaj CLI netlify. Użytkownik loguje się i wdraża przyciskami na karcie Netlify w programie.', 'NO inicies sesión ni despliegues tú mismo y no ejecutes la CLI de netlify. El usuario inicia sesión y despliega con los botones de la tarjeta de Netlify de la app.',
    );
    return `${text}\n\n[koordo: ${netlify} ${onCard('Netlify', '')}]`;
  }
  if (wantsVercel(text)) {
    const vercel = t(
      'do NOT sign in or deploy yourself and do not run the vercel CLI. Vercel needs no config file for a typical site. The user signs in and deploys with the buttons in the Vercel card of the app.',
      'NIE loguj się, NIE wdrażaj sam i nie uruchamiaj CLI vercel. Typowa strona nie potrzebuje pliku konfiguracji. Użytkownik loguje się i wdraża przyciskami na karcie Vercel w programie.', 'NO inicies sesión ni despliegues tú mismo y no ejecutes la CLI de vercel. Vercel no necesita archivo de configuración para un sitio típico. El usuario inicia sesión y despliega con los botones de la tarjeta de Vercel de la app.',
    );
    return `${text}\n\n[koordo: ${vercel} ${onCard('Vercel', '')}]`;
  }
  if (wantsCloud(text)) {
    const cloud = t(
      'do NOT sign in or deploy yourself. If the project has no wrangler config yet, prepare wrangler.jsonc for Cloudflare Workers (static assets for a static site). The user signs in and deploys with the buttons in the Cloudflare card of the app.',
      'NIE loguj się i NIE wdrażaj sam. Jeśli projekt nie ma jeszcze pliku wrangler, przygotuj wrangler.jsonc dla Cloudflare Workers (static assets dla strony statycznej). Użytkownik loguje się i wdraża przyciskami na karcie Cloudflare w programie.', 'NO inicies sesión ni despliegues tú mismo. Si el proyecto aún no tiene configuración de wrangler, prepara wrangler.jsonc para Cloudflare Workers (recursos estáticos para un sitio estático). El usuario inicia sesión y despliega con los botones de la tarjeta de Cloudflare de la app.',
    );
    return `${text}\n\n[koordo: ${cloud} ${onCard('Cloudflare', '')}]`;
  }
  if (!/\b(wlacz|odpal|uruchom|run|start|launch)/.test(m) || !/\b(projekt|stron|serwer|aplikacj|apk|appk|project|site|website|server|app\b|page)/.test(m)) return text;
  const note = t(
    'do NOT start the server yourself (not through start.bat, not in the background, not in a separate window), even if that happened earlier in this conversation. If it has to be started, add "uruchom": true to the koordo block.',
    'serwera NIE uruchamiaj sam (ani przez start.bat, ani w tle, ani w osobnym oknie), nawet jeśli wcześniej w tej rozmowie tak było. Jeśli trzeba go włączyć, dodaj do bloku koordo "uruchom": true.', 'NO arranques el servidor tú mismo (ni con start.bat, ni en segundo plano, ni en una ventana aparte), aunque se haya hecho antes en esta conversación. Si hay que arrancarlo, añade "uruchom": true al bloque koordo.',
  );
  return `${text}\n\n[koordo: ${note}]`;
}

/** Dowodzi pierwsza rola na liście. */
export const leads = (config: Config, name: string) => {
  const role = config.agents.find((a) => a.name === name)?.role;
  return !!role && (isRole(role, 'coordinator') ||
    (role === config.roles[0]?.name && !config.agents.some((a) => isRole(a.role, 'coordinator'))));
};

/** Zdanie dla modelu. O samych uprawnieniach decyduje `readOnly`. */
export const handsOff = () => t('You do not write files', 'Nie piszesz plików', 'Tú no escribes archivos');

/** Znacznik dla engine.rs w liście MCP. Sam strażnik (i nikt, gdy go nie ma) go nie dostaje. */
const guardianMark = (config: Config, name: string) => {
  const guardian = guardianOf(config);
  return guardian && guardian.name !== name ? [`!private=${guardian.tool}|${guardian.model}`] : [];
};

const titleField = () => t('what will change, up to 60 characters', 'co się zmieni, do 60 znaków', 'qué cambiará, hasta 60 caracteres');

/** Co wpisać w pole zlecenia. */
const taskField = () =>
  t('the goal, the files to change, what to leave alone and how to tell it is done; that person does not see this conversation', 'cel, pliki do zmiany, czego nie ruszać i po czym poznać, że gotowe; ta osoba nie widzi tej rozmowy', 'el objetivo, los archivos que cambiar, qué no tocar y cómo saber que está hecho; esa persona no ve esta conversación');

/** Sama prośba o „pełny opis” kończyła się gotowym kodem w zleceniu, który programista tylko przepisywał, a recenzent dostawał jeszcze raz. */
const taskShape = () =>
  t(
    'Keep a task short: the goal, the files, the limits and how to tell it is done. Include what you found out and the Programmer cannot find alone. Do not write the code for the Programmer and do not paste files: point to the file and the place. Quote literally only what must be exactly like that, such as text for the page, an address or a color. When outside code is needed, say where to get it and paste it only if the Programmer cannot fetch it.',
    'Zlecenie pisz krótko: cel, pliki, ograniczenia i po czym poznać, że gotowe. Dodaj ustalenia, których Programista sam nie znajdzie. Nie pisz kodu za Programistę i nie wklejaj plików: wskaż plik i miejsce. Dosłownie podawaj tylko to, co ma być dokładnie takie, np. tekst na stronę, adres albo kolor. Gdy potrzebny jest kod z zewnątrz, napisz, skąd go wziąć, a wklej go tylko wtedy, gdy Programista nie może go pobrać.',
    'Escribe tareas cortas: el objetivo, los archivos, los límites y cómo saber que está hecho. Añade lo que averiguaste y el Programador no puede encontrar solo. No escribas el código por el Programador ni pegues archivos: indica el archivo y el lugar. Cita literalmente solo lo que deba ser exactamente así, como un texto para la página, una dirección o un color. Si hace falta código externo, di de dónde sacarlo y pégalo solo si el Programador no puede obtenerlo.',
  );

/** Pole zlecenia w bloku; nazwy kluczy są częścią protokołu i nie zależą od języka. */
const orderBlock = (to: string) =>
  `\`\`\`koordo\n{"zlec":{"komu":"${to}","tytul":"${titleField()}","zadanie":"${taskField()}"}}\n\`\`\``;

const manyBlock = (names: string[]) =>
  `\`\`\`koordo\n{"zlec":[${names.slice(0, 2).map((name) => `{"komu":"${name}","tytul":"${titleField()}","zadanie":"${taskField()}"}`).join(',')}]}\n\`\`\``;
const coders = (config: Config, lead: string) => config.agents.filter((a) => a.name !== lead && isRole(a.role, 'programmer')).map((a) => a.name);

const together = () =>
  t(
    'You have several programmers. When the work splits into parts that change different files, hand them out all at once, one per programmer; if two parts touch the same file, give both to one person. Write one sentence about who gets what, and end with the block',
    'Masz kilku programistów. Gdy praca dzieli się na części, które zmieniają różne pliki, zleć je wszystkie naraz, po jednej na programistę; jeśli dwie części dotykają tego samego pliku, daj obie jednej osobie. Napisz jedno zdanie, kto co dostaje, i zakończ blokiem',
    'Tienes varios programadores. Cuando el trabajo se divida en partes que cambian archivos distintos, repártelas todas a la vez, una por programador; si dos partes tocan el mismo archivo, dáselas a la misma persona. Escribe una frase sobre quién recibe qué y termina con el bloque',
  );

/** Wartości publiczne (klucze `NEXT_PUBLIC_*`, `VITE_*`, DSN) idą do `.env.local`, nie na stałe do kodu; program sam ostrzega po pushu, których kluczy brakuje buildowi z GitHuba. */
const atAgent = () =>
  t(
    'If the user names a team member with @ inside the message, they want that agent used for this task: hand it over with a block to that agent (when it is a task, not a question about the agent). Do not start an agent that was only mentioned in a question.',
    'Gdy użytkownik oznaczy w środku wiadomości kogoś z zespołu przez @, chce użyć właśnie tego agenta do tego zadania: zleć mu je blokiem (gdy to zadanie, a nie pytanie o tego agenta). Nie uruchamiaj agenta, którego wspomniano tylko w pytaniu.',
    'Si el usuario nombra con @ a alguien del equipo dentro del mensaje, quiere usar a ese agente para esta tarea: encárgasela con un bloque (cuando es una tarea, no una pregunta sobre el agente). No arranques a un agente mencionado solo en una pregunta.',
  );

const publicValues = () =>
  t(
    'A public config value (a key such as NEXT_PUBLIC_*, VITE_*, a Sentry DSN) goes in .env.local and only its name in .env.example, never hardcoded in the code. Secrets (service_role, secret keys) never go in the repository. The app itself warns the user after a push which .env keys the GitHub build lacks.',
    'Wartość publiczną (klucz typu NEXT_PUBLIC_*, VITE_*, DSN Sentry) wpisuj do .env.local, a w .env.example tylko jej nazwę; nigdy na stałe w kodzie. Sekrety (service_role, klucze tajne) nie trafiają do repozytorium. Program sam ostrzega użytkownika po pushu, których kluczy z .env nie ma build z GitHuba.',
    'Un valor público de configuración (una clave como NEXT_PUBLIC_*, VITE_*, un DSN de Sentry) va en .env.local y en .env.example solo su nombre, nunca fijo en el código. Los secretos (service_role, claves secretas) nunca van al repositorio. La app avisa al usuario tras un push de qué claves de .env le faltan a la compilación de GitHub.',
  );

/**
 * Przy Programiście w zespole dowodzący i recenzent nie dostają narzędzi do pisania.
 * Sama recenzja jest bez pisania zawsze, także gdy Programista zniknął w międzyczasie z zespołu.
 */
export function readOnly(config: Config, name: string, job?: Job): boolean {
  if (job?.review) return true;
  const role = config.agents.find((a) => a.name === name)?.role ?? '';
  return (isRole(role, 'reviewer') || leads(config, name)) && config.agents.some((a) => a.name !== name && isRole(a.role, 'programmer'));
}

/** Dopisek do instrukcji dowodzącego: kogo ma i jak mu zlecać. */
export function briefing(config: Config, name: string): string {
  const team = config.agents.filter((a) => a.name !== name && a !== guardianOf(config));
  const role = config.agents.find((a) => a.name === name)?.role ?? '';
  const noWrites = readOnly(config, name);
  if (isRole(role, 'reviewer') && noWrites) return `\n\n${handsOff()}${t(': you only read and judge.', ': tylko czytasz i oceniasz.', ': tú solo lees y valoras.')}`;
  if (!leads(config, name) || !team.length) return '';
  const list = team.map((a) => `- ${a.name} (${a.role || t('no role', 'bez roli', 'sin rol')}, ${a.tool}${engineOf(a) === 'opencode' ? t(', cannot run commands', ', nie uruchamia poleceń', ', no puede ejecutar comandos') : ''})`).join('\n');
  // z Programistą w zespole dowodzący traci narzędzia do pisania (engine.rs), bo sama prośba nie wystarczała
  const work = noWrites
    ? handsOff() +
      t(
        ', not even through commands: hand every code change, however small, to the Programmer, even if you wrote code yourself earlier in this conversation. After the Programmer finishes, the app runs the checks and the review itself, so do not order them. Answer questions yourself.',
        ', także przez polecenia: każdą zmianę w kodzie, nawet drobną, zlecaj Programiście, także gdy wcześniej w tej rozmowie pisałeś sam. Po pracy Programisty program sam uruchamia sprawdzenia i recenzję, więc ich nie zlecaj. Sam odpowiadaj na pytania.', ', ni siquiera mediante comandos: entrega cada cambio de código, por pequeño que sea, al Programador, aunque antes en esta conversación hayas escrito código tú. Cuando el Programador termine, la app ejecuta las comprobaciones y la revisión sola, así que no las encargues. Responde tú a las preguntas.',
      )
    : t(
        'Hand code to the Programmer instead of writing it yourself, and reviews to the Reviewer; answer questions and do small things yourself.',
        'Kod zlecaj Programiście zamiast pisać go samemu, a przegląd Recenzentowi; sam odpowiadaj na pytania i rób drobiazgi.', 'Entrega el código al Programador en lugar de escribirlo tú, y las revisiones al Revisor; responde a las preguntas y haz tú las cosas pequeñas.',
      );
  const how = t('You hand out one task at a time: write one sentence about who gets what, and end with the block', 'Zlecasz po jednym zadaniu: napisz jedno zdanie, co komu dajesz, i zakończ blokiem', 'Repartes una tarea cada vez: escribe una frase sobre quién recibe qué y termina con el bloque');
  const after = t('The report comes back to you by itself. After the last one, tell the user what was built.', 'Raport wróci do Ciebie sam. Po ostatnim powiedz użytkownikowi, co powstało.', 'El informe te llega solo. Después del último, cuenta al usuario lo que se ha construido.');
  const many = coders(config, name);
  const hand = many.length > 1 ? `${together()}\n${manyBlock(many)}` : `${how}\n${orderBlock(t('a name from the list', 'nazwa z listy', 'un nombre de la lista'))}`;
  return `\n\n${t('You lead the team:', 'Dowodzisz zespołem:', 'Diriges el equipo:')}\n${list}\n${work} ${hand}\n${taskShape()}\n${after}\n${atAgent()}\n${publicValues()}`;
}

export function runMode(project: Project, order?: Order) {
  return order ? order.solo : project.solo;
}

export function soloAgent(agent: Agent, solo: Project['solo']): Agent {
  if (!solo) return agent;
  const pick = solo.choice;
  const model = pick && pick.name === agent.name && pick.tool === agent.tool ? pick : undefined;
  return { ...agent, model: model?.model ?? agent.model, effort: model?.effort ?? agent.effort, role: '', subagents: false };
}

const soloInstructions = () => t(
  'Work alone. Carry out the request directly and verify your changes. Do not delegate or start subagents. Report what you checked.',
  'Pracujesz solo. Wykonaj zadanie samodzielnie i sprawdź swoje zmiany. Nie deleguj pracy i nie uruchamiaj podagentów. Napisz, co udało się sprawdzić.',
  'Trabaja en solitario. Realiza la tarea directamente y verifica los cambios. No delegues ni inicies subagentes. Explica qué comprobaste.',
);

/** Wszystko, co polecenie `send` w commands/run.rs dostaje o jednym uruchomieniu agenta. */
export function sendArgs(p: Project, agent: Agent, text: string, { run, session, job, order, images = [], reply }: { run: number; session?: string; job?: Job; order?: Order; images?: string[]; reply?: Reply }) {
  const { config } = p;
  // foldery do odczytu i dopiski [koordo: …] tylko dla Twoich wiadomości, nigdy dla zleceń agentów
  const mine = !order || !!order.mine;
  const solo = runMode(p, order);
  agent = soloAgent(agent, solo);
  const withoutBrowser = order?.withoutBrowser;
  const recovery = withoutBrowser ? t(
    ' Continue without a browser. Do not retry the blocked operation. Check files statically and report any unverified behavior.',
    ' Kontynuuj bez przeglądarki. Nie ponawiaj zablokowanej operacji. Sprawdź pliki statycznie i zgłoś, czego nie udało się potwierdzić.',
    ' Continúa sin navegador. No repitas la operación bloqueada. Revisa los archivos estáticamente e indica qué quedó sin verificar.',
  ) : '';
  return {
    run, folder: config.folder, agent, session,
    readOnly: !solo && readOnly(config, agent.name, job),
    instructions: (solo ? soloInstructions() + ' ' + publicValues() : (config.roles.find((r) => r.name === agent.role)?.instructions ?? '') + briefing(config, agent.name)) + recovery,
    prompt: withReply(withImages(mine ? forAgent(text) : text, images), reply) + (solo ? `\n\n[koordo: ${soloInstructions()}]` : remind(config, agent.name)),
    mcp: [...config.mcp, ...(withoutBrowser ? ['!browser'] : []), ...guardianMark(config, agent.name)],
    dirs: mentionedFolders(p.posts, mine ? text : '').filter((dir) => !(mine ? reopened(config, text) : config).closed?.includes(folderKey(dir))),
  };
}

/**
 * Przypomnienie przy samej wiadomości. W długiej rozmowie dowodzący po utracie pisania odmawiał,
 * zamiast zlecić, choć instrukcja systemowa mówiła co robić.
 */
export function remind(config: Config, name: string): string {
  const programmer = leads(config, name) && config.agents.find((a) => a.name !== name && isRole(a.role, 'programmer'));
  if (!programmer) return '';
  const note = t(
    ', but your team can. If this message calls for a change in files, do not refuse and do not paste content to be inserted; write one sentence and end with the block',
    ', ale zespół może. Jeśli z tej wiadomości wynika zmiana w plikach, nie odmawiaj i nie wklejaj treści do wstawienia, tylko napisz jedno zdanie i zakończ blokiem', ', pero tu equipo sí. Si este mensaje pide cambiar archivos, no te niegues ni pegues contenido para insertar; escribe una frase y termina con el bloque',
  );
  const many = coders(config, name);
  return `\n\n[koordo: ${handsOff()}${note}\n${many.length > 1 ? `${manyBlock(many)}\n${together()}` : orderBlock(programmer.name)}]`;
}
