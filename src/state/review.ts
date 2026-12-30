import { t } from '../i18n.ts';
import { learned, mergedMemory } from '../memory.ts';
import { type ReviewReport, instructions } from '../reviewReport.ts';
import { report } from './answers.ts';
import { say } from './posts.ts';
import { idle } from './projects.ts';
import { isRole } from './team.ts';
import { type Job, MUTED, type Order, type Project, RED, type ReviewChoice, type Verified, type Worktree, YELLOW } from './types.ts';

/** „Scal” po Twoim kliknięciu, gdy zadanie nie przeszło całej drogi. Resztę robi to samo co po udanej recenzji. */
export const mergeNow = (p: Project, branch: string): Project => (idle(p) ? { ...p, paused: undefined, unproven: undefined, ready: ['github', 'cloud'], manualBranch: branch, merge: p.commits?.at(-1)?.text || branch.replace('koordo/', '').replaceAll('-', ' ') } : p);

/** „Sprawdź teraz” po Twoim kliknięciu: te same sprawdzenia, ale skryptom projektu już ufasz. */
export const proveNow = (p: Project, run: number): Project => {
  if (!p.unproven || !idle(p)) return p;
  const { unchecked, ...job } = p.unproven;
  return { ...p, paused: undefined, unproven: undefined, checking: { run, since: unchecked ?? run, job, trusted: true } };
};

/** Koniec scalania gałęzi zadania. Wynik innego scalenia niż oczekiwane niczego nie zmienia. */
export function merged(project: Project, merge: string, { said, error }: { said?: string | null; error?: string }, now: number): Project {
  if (project.merge !== merge) return project;
  const failed = error !== undefined;
  const text = failed ? error : said;
  const next = text ? say(project, 'koordo', failed ? RED : MUTED, text, now) : project;
  const result = failed ? t('Merge failed. Do not report completion.', 'Scalenie nie powiodło się. Nie zgłaszaj zakończenia pracy.', 'Falló la fusión. No des el trabajo por terminado.') + '\n' + error
    : said || t('Koordo did not confirm a merge.', 'Koordo nie potwierdził scalenia.', 'Koordo no confirmó una fusión.');
  const queue = next.queue.map(order => {
    if (!order.awaitingMerge) return order;
    const { awaitingMerge, ...report } = order;
    return { ...report, text: report.text + '\n\nKoordo (Git)\n' + result };
  });
  return mergedMemory({ ...next, queue, merge: undefined, manualBranch: undefined, mergePreview: undefined, ready: failed ? undefined : next.ready }, !failed);
}

/** Gdy z paczki nikt już nie pracuje ani nie czeka, jej zmiany idą razem do sprawdzeń. */
export function settle(project: Project): Project {
  const pool = project.batch;
  if (!pool || project.checking) return project;
  const busy = project.queue.some((o) => o.batch === pool.id) || Object.values(project.chats).some((c) => c.run !== undefined && c.job?.batch === pool.id);
  if (busy) return project;
  const { jobs } = pool;
  const next = { ...project, batch: undefined };
  if (pool.failed) return say({ ...next, ready: undefined, merge: undefined }, 'koordo', RED, t(
    'Incomplete task. An agent failed. Review the changes before retrying.',
    'Niepełne zadanie. Jeden z agentów zgłosił błąd. Sprawdź zmiany przed ponowieniem.',
    'Tarea incompleta. Falló un agente. Revisa los cambios antes de volver a intentarlo.',
  ), Date.now());
  if (!jobs.length) return next;
  const last = jobs.at(-1)!;
  const all = (pick: (job: Job) => string) => (jobs.length > 1 ? jobs.map((job) => `${job.author}: ${pick(job)}`).join('\n\n') : pick(last));
  // poprawki bierze ten, kto skończył ostatni, i dostaje opis całości
  const job: Job = { ...last, batch: undefined, task: all((j) => j.task), said: all((j) => j.said ?? ''), left: Math.min(...jobs.map((j) => j.left)), notes: jobs.flatMap((j) => (j.note ? [j.note] : [])), learned: jobs.flatMap((j) => j.learned ?? []) };
  return { ...next, checking: { run: pool.run, since: pool.since, job } };
}

/** Tyle razy praca może wrócić do poprawki, zanim koordo odda decyzję Tobie. */
export const ROUNDS = 2;

const sendBack = (project: Project, job: Job, why: string, text: string, now: number): Project => {
  if (job.round >= ROUNDS) {
    const stopped = say(project, 'koordo', RED, `${why} ${t(`Still not right after ${ROUNDS} fixes, so I am stopping. Decide what next.`, `Po ${ROUNDS} poprawkach nadal nie jest dobrze, więc zatrzymuję. Zdecyduj, co dalej.`, `Sigue sin estar bien tras ${ROUNDS} correcciones, así que paro. Decide qué hacer.`)}\n\n${text}`, now);
    if (!job.boss) return stopped;
    const ask = t(
      'The automatic fix limit was reached. Summarize the remaining errors and ask the user what to do. Do not delegate or approve changes until they respond.',
      'Osiągnięto limit automatycznych poprawek. Podsumuj pozostałe błędy i zapytaj użytkownika, co dalej. Wstrzymaj zlecenia i akceptację zmian do jego odpowiedzi.',
      'Se alcanzó el límite de correcciones. Resume los errores pendientes y pregunta al usuario cómo seguir. Espera su respuesta antes de delegar o aprobar cambios.',
    ) + `\n\n${job.task}\n${why}\n${text}`;
    return { ...stopped, queue: [...stopped.queue, { from: job.author, to: job.boss, text: ask, left: job.left, report: true }] };
  }
  const order = { from: 'koordo', to: job.author, left: job.left, job: { ...job, findings: undefined, checks: undefined, unchecked: undefined, approved: undefined, review: false, round: job.round + 1 } };
  const sent = say(project, 'koordo', RED, `${why} · ${t('Queued for fixes', 'W kolejce do poprawy', 'En cola para corregir')} → @${job.author} (${job.round + 1}/${ROUNDS})`, now);
  return { ...sent, queue: [...project.queue, { ...order, text: `${text}\n\n${t('Fix this. The task was:', 'Popraw to. Zadanie było takie:', 'Corrige esto. La tarea era:')}\n${job.task}` }] };
};

/** Zadanie programisty ląduje w #budowa (albo wraca do już zapisanego), żeby samo oznaczyło się jako zrobione. */
export function track(project: Project, text: string, by: string, now: number): { project: Project; id: string } {
  // zlecenia zaczynają się od opisu projektu, który jest zawsze ten sam; o zadaniu mówi dopiero cel
  const first = (x: string) => {
    const whole = x.split('\n').find((l) => l.trim())?.trim() ?? x;
    const line = whole.length > 140 ? whole.replace(/^.*?\b(?:Cel|Goal|Objetivo):\s*/, '') : whole;
    return line.length > 140 ? line.slice(0, 140).replace(/\s+\S*$/, '') + '…' : line;
  };
  const line = first(text);
  const old = project.notes.find((n) => n.kind === 'task' && !n.done && first(n.text) === line);
  if (old) return { project, id: old.id };
  const id = `${now}-t`;
  return { project: { ...project, notes: [...project.notes, { id, kind: 'task', text: line, by }] }, id };
}

// zrobiony pomysł przechodzi do #budowa dopiero teraz, razem z oznaczeniem „zrobione”
const finish = (project: Project, job: Job): Project => {
  const ids = [job.note, ...(job.notes ?? [])];
  if (!job.note) return project;
  const pending = [...new Set(ids.filter((id): id is string => !!id))];
  return { ...project,
    memory: project.memory?.enabled ? { ...project.memory, pending, found: job.learned } : project.memory,
    notes: project.notes.map(n => pending.includes(n.id) ? { ...n, done: true, kind: n.kind === 'idea' ? 'task' : n.kind } : n),
  };
};

function unverified(project: Project, job: Job, now: number, reason: string): Project {
  const text = t('Unverified', 'Nie zweryfikowano', 'Sin verificar') + ' — ' + reason;
  const next = say({ ...project, ready: undefined, merge: undefined, unproven: job.unchecked === undefined ? undefined : { ...job, review: false } }, 'koordo', YELLOW, text, now);
  if (job.boss) next.queue = [...next.queue, { from: job.author, to: job.boss, text: report(job.author, text), left: job.left, report: true }];
  return attachReport(next, { status: 'skip', automatedOnly: true, task: job.task.slice(0, 140), round: job.round, findings: {}, checks: [] });
}

/** Recenzja przeszła, ale kodu nikt nie uruchomił: praca nie scala się sama, a koordynator wie, że to jeszcze nie koniec. */
function waitForProof(project: Project, job: Job, remarks: string, now: number): Project {
  const text = t(
    'The review passed, but nobody has run this code yet, so I am not merging it.',
    'Recenzja przeszła, ale nikt jeszcze nie uruchomił tego kodu, więc go nie scalam.',
    'La revisión pasó, pero nadie ha ejecutado este código todavía, así que no lo fusiono.');
  const next = say({ ...project, ready: undefined, merge: undefined, unproven: { ...job, review: false, approved: remarks } }, 'koordo', YELLOW, text, now);
  if (!job.boss) return next;
  const said = `${report(job.author, job.said || '')}\n\n${text} ${t(
    'Do not call the work finished. Tell the user in one sentence to click “Check now” in the chat. Do not delegate anything new for this.',
    'Nie nazywaj pracy skończoną. Napisz użytkownikowi jednym zdaniem, żeby kliknął „Sprawdź teraz” w czacie. Nie zlecaj z tego powodu nic nowego.',
    'No des el trabajo por terminado. Di al usuario en una frase que pulse «Comprobar ahora» en el chat. No encargues nada nuevo por esto.')}`;
  return { ...next, queue: [...next.queue, { from: job.author, to: job.boss, text: said, left: job.left, report: true }] };
}

/** Praca przeszła: podsumowanie dla Ciebie i raport do tego, kto zlecał. */
const passed = (project: Project, job: Job, marks: string, now: number, remarks = ''): Project => {
  const head = remarks ? `${marks}\n\n${t('Reviewer notes (not blocking):', 'Uwagi recenzenta (nie blokują):', 'Notas del revisor (no bloquean):')}\n${remarks}` : marks;
  const next: Project = finish({ ...say(project, 'koordo', MUTED, marks, now), ready: ['github', 'cloud'], merge: project.commits?.at(-1)?.text || job.task.split('\n')[0] }, job);
  if (!job.boss) return next;
  const advice = remarks ? `\n\n${t('Decide: order the Programmer to apply the notes that are worth it, or accept the work as it is.', 'Zdecyduj: zleć Programiście te uwagi, które warto wprowadzić, albo przyjmij pracę taką, jaka jest.', 'Decide: encarga al Programador aplicar las notas que merezcan la pena o acepta el trabajo tal como está.')}` : '';
  const text = `${report(job.author, job.said || t('Finished without a description.', 'Koniec pracy bez opisu.', 'Terminó sin descripción.'))}\n\n${t('Checked', 'Sprawdzone', 'Comprobado')}: ${head}${advice}`;
  return { ...next, queue: [...next.queue, { from: job.author, to: job.boss, text, left: job.left, report: true, awaitingMerge: true }] };
};

function attachReport(project: Project, review: ReviewReport, worktree?: Worktree): Project {
  return { ...project, posts: [...project.posts.slice(0, -1), { ...project.posts.at(-1)!, review, worktree }] };
}

// logowanie, płatności, baza, serwer i ustawienia projektu: tu mała zmiana też potrafi dużo zepsuć
const RISKY = /auth(?!or(?!i[sz]))|log-?in|(?<!de)sign-?(in|up)|session|passw|token|secret|crypt|permission|polic(y|ies)\.|pay(?!load)|checkout|billing|stripe|(?<!b|rec)order|webhook|middleware|proxy|migrat|supabase|firebase|prisma|drizzle|schema|database|sql|server|actions?\.|(^|\/)(api|db|\.github)\/|(^|\/)route\.|(^|\/)\.|config|package(-lock)?\.json|[-.]lock|\.(sh|ps1|bat|cmd|ya?ml|toml)$/i;

// to samo w treści zmienionych wierszy: logowanie i uprawnienia, sekrety, płatności, usuwanie danych, uruchamianie poleceń, wstrzykiwanie HTML
const SENSITIVE = /auth(?!or(?!i[sz]))|log-?in\b|passw|secret|credential|api[-_]?key|token|permission|\brole\b(?!=["'{])|admin|session|cookie|jwt|crypt|payment|checkout|refund|stripe|delete\s+from|drop\s+(table|column|policy|schema|database|function)|truncate\s+table|alter\s+table|\bgrant\b|\brevoke\b|row level security|\.delete\(\s*\)|delete(Many|One|All)\b|(axios|api|client|http)\.delete\(|method:\s*['"`]delete|\bunlink|\brm(Sync|tree|dir)|\brm\s+-|fs\.rm|remove_(dir|file)|remove-item|innerHTML|\beval\(|new Function\(|child_process|\bexec(Sync|File)|\bspawn|Command::new|subprocess|os\.system|(process|import\.meta)\.env|\bcors\b/i;

/**
 * Mała zmiana, którą testy albo build już sprawdziły: wystarczy lekka recenzja. Bez pewności zostaje pełna.
 * ponytail: ryzyko poznajemy po słowach w nazwach plików i w zmienionych wierszach, a nie po znaczeniu; błędny rachunek w zwykłym pliku dostanie lekką
 */
export const small = ({ files, checks, lines, changed }: Verified): boolean =>
  typeof changed === 'string' && (files.every((f) => /\.(md|txt)$/i.test(f)) || !SENSITIVE.test(changed)) &&
  typeof lines === 'number' && lines <= 60 && files.length <= 5 && !files.some((f) => RISKY.test(f)) &&
  checks.every((c) => c.ok) && checks.some((c) => c.name !== 'lint');

/** Same obrazy, a sprawdzenia przeszły: recenzent kodu nie ma czego czytać, a wygląd oceniasz Ty. SVG może nieść skrypt, więc idzie do recenzji. */
export const onlyImages = ({ files, checks }: Verified): boolean =>
  files.length > 0 && files.every((f) => /\.(png|jpe?g|webp|gif)$/i.test(f)) && checks.length > 0 && checks.every((c) => c.ok);

/** Wynik sprawdzeń. Spóźniony (po „Stop wszystko”) jest ignorowany. */
export function checked(project: Project, run: number, result: Verified, now: number): Project {
  if (project.checking?.run !== run) return project;
  const { since } = project.checking;
  const next: Project = { ...project, checking: undefined, unproven: undefined, ready: undefined };
  // jest co sprawdzać, a nic się nie sprawdziło
  const job: Job = { ...project.checking.job, unchecked: result.note && !result.checks.length ? since : undefined };
  // samo sprawdzanie padło, więc nie wiadomo nawet, które pliki się zmieniły
  if (result.note && result.files[0] === '?') return unverified(next, job, now, result.note);
  // bez zmian w plikach nie ma czego sprawdzać
  if (!result.files.length) {
    // pusty branch zadania też trzeba sprzątnąć
    next.merge = '';
    // samo sprawdzenie projektu też czegoś uczy, a nie ma czego scalać
    next.memory = learned(next, job.learned).memory;
    if (!job.boss) return next;
    return { ...next, queue: [...next.queue, { from: job.author, to: job.boss, text: report(job.author, job.said || t('Finished without changing any files.', 'Koniec pracy bez zmian w plikach.', 'Terminó sin cambiar ningún archivo.')), left: job.left, report: true, awaitingMerge: true }] };
  }
  const marks = result.checks.map((c) => `${c.ok ? '✓' : '✗'} ${c.name}`).join(' ');
  const changed = { ...next, ready: undefined };
  const noted = result.note ? say(changed, 'koordo', YELLOW, result.note, now) : changed;
  const failed = result.checks.find((c) => !c.ok);
  if (failed) {
    const errors = result.checks.filter((c) => !c.ok).map((c) => `${c.name}\n\`\`\`\n${c.output}\n\`\`\``).join('\n');
    return attachReport(sendBack(noted, { ...job, marks }, marks, errors, now), {
      status: 'fail', automatedOnly: true, task: job.task.slice(0, 140), round: job.round, findings: {},
      checks: result.checks.map(({ name, ok, output }) => ({ name, ok, output: ok ? undefined : output })),
    });
  }
  // recenzja przeszła wcześniej i brakowało tylko tego
  if (job.approved !== undefined) {
    if (job.unchecked !== undefined) return { ...noted, unproven: job };
    return passed(noted, job, [marks, `✓ ${t('review', 'recenzja', 'revisión')}`].filter(Boolean).join(' '), now, job.approved);
  }
  const reviewer = project.config.agents.find((a) => isRole(a.role, 'reviewer') && a.name !== job.author);
  if (!reviewer) return marks ? passed(noted, job, marks, now) : unverified(next, job, now,
    result.note || t('No checks or reviewer.', 'Brak sprawdzeń i recenzenta.', 'Sin comprobaciones ni revisor.'));
  // włączone pytanie o recenzję i Twój wcześniejszy wybór mają pierwszeństwo
  if (!project.ask && (job.light === undefined || job.autoLight) && onlyImages(result))
    return passed(noted, job, `${marks} · ${t('images only, no code review', 'same obrazy, bez recenzji kodu', 'solo imágenes, sin revisión de código')}`, now);
  const list = result.files.map((f, i) => {
    const count = result.counts?.[i];
    return `- ${f}${count ? ` (+${count[0]} −${count[1]})` : ''}`;
  }).join('\n');
  const unsent = (project.commits ?? []).map((c) => `- ${c.text}`).join('\n');
  const text = t(
    `Review a change in the project. Do not fix anything.\n\nThe task was:\n${job.task}\n\nChanged files (added and removed lines in brackets):\n${list}\n\nFirst read every added and removed line of code: git diff HEAD shows them. Read whole any file it does not show (new, already committed or outside a repository). Do not read binary, generated and lock files line by line; check their source and the result. If you could not read a change, report it as skip with the file name.\n\nJudge whether the change does what was asked, whether it has bugs or security holes, and whether it holds unneeded, duplicated or overcomplicated code. Report FIX only for what breaks behavior or security or clearly does not do what was asked; style, preferences and small improvements go after OK in a short list of notes. Do not report what you cannot check in the files (for example which version of a package exists online). After its checks the app itself raises packages to their newest versions, so a version newer than the one in the task is not an error: do not report it and do not ask to lower it. If there is nothing, start your answer with the word OK. Otherwise start with the word FIX and list the remarks with file and line. When it is OK, put in the block {"commit": "..."}: one line of at most 72 characters that sums up everything not yet committed, not just this task. Descriptions so far:\n${unsent}`,
    `Przejrzyj zmianę w projekcie. Niczego nie poprawiaj.\n\nZadanie było takie:\n${job.task}\n\nZmienione pliki (w nawiasie dodane i usunięte linijki):\n${list}\n\nNajpierw przeczytaj każdą dodaną i usuniętą linijkę kodu: pokaże je git diff HEAD. Plik, którego tam nie ma (nowy, już w commicie albo poza repozytorium), przeczytaj w całości. Plików binarnych, generowanych i lockfile nie czytaj linijka po linijce, tylko sprawdź ich źródło i wynik. Zmianę, której nie udało się przeczytać, zgłoś jako skip z nazwą pliku.\n\nOceń, czy zmiana robi to, o co proszono, czy ma błędy lub dziury w bezpieczeństwie i czy nie ma w niej zbędnego, powielonego albo przekombinowanego kodu. POPRAW zgłaszaj tylko za to, co psuje działanie lub bezpieczeństwo albo wyraźnie nie robi tego, o co proszono; styl, upodobania i drobne ulepszenia dopisz po OK jako krótką listę uwag. Nie zgłaszaj tego, czego nie da się sprawdzić w plikach (np. jaka wersja pakietu istnieje w sieci). Po sprawdzeniach program sam podnosi paczki do najnowszych wersji, więc wersja nowsza niż w zadaniu nie jest błędem: nie zgłaszaj jej i nie każ jej obniżać. Gdy nic, zacznij odpowiedź słowem OK. Inaczej zacznij słowem POPRAW i wypisz uwagi z plikiem i linią. Gdy jest OK, dodaj w bloku {"commit": "..."}: jedną linię do 72 znaków, która streszcza wszystko, co nie jest jeszcze w commicie, nie tylko to zadanie. Dotychczasowe opisy:\n${unsent}`, `Revisa un cambio en el proyecto. No corrijas nada.\n\nLa tarea era:\n${job.task}\n\nArchivos cambiados (líneas añadidas y eliminadas entre paréntesis):\n${list}\n\nPrimero lee cada línea de código añadida y eliminada: git diff HEAD las muestra. Lee entero el archivo que no aparezca ahí (nuevo, ya con commit o fuera de un repositorio). No leas línea a línea los archivos binarios, generados ni de bloqueo; comprueba su origen y el resultado. Si no pudiste leer un cambio, indícalo como skip con el nombre del archivo.\n\nValora si el cambio hace lo que se pidió, si tiene errores o agujeros de seguridad y si contiene código innecesario, duplicado o demasiado complicado. Marca FIX solo para lo que rompe el comportamiento o la seguridad o claramente no hace lo pedido; el estilo, las preferencias y las mejoras pequeñas van después de OK en una lista corta de notas. No informes de lo que no puedas comprobar en los archivos (por ejemplo, qué versión de un paquete existe en internet). Tras las comprobaciones, la propia app sube los paquetes a sus versiones más nuevas, así que una versión más nueva que la de la tarea no es un error: no la señales ni pidas bajarla. Si no hay nada, empieza la respuesta con la palabra OK. Si no, empieza con la palabra FIX y enumera las observaciones con archivo y línea. Cuando esté OK, pon en el bloque {"commit": "..."}: una línea de 72 caracteres como máximo que resuma todo lo que aún no tiene commit, no solo esta tarea. Descripciones hasta ahora:\n${unsent}`,
  );
  const checks = result.checks.map(({ name, ok }) => ({ name, ok }));
  const order: Order = { from: 'koordo', to: reviewer.name, text, left: job.left, job: { ...job, marks: marks || (result.note ? t('checks not run', 'sprawdzenia nieuruchomione', 'comprobaciones no ejecutadas') : ''), checks, review: true } };
  if (project.ask) return { ...noted, asking: order };
  // Twój wcześniejszy wybór ma pierwszeństwo
  const chosen = job.autoLight ? undefined : job.light;
  const light = chosen ?? small(result);
  const autoLight = (chosen === undefined && light) || undefined;
  return { ...noted, queue: [...noted.queue, sized({ ...order, job: { ...order.job!, light: light || chosen, autoLight } }, light)] };
}

/** Lekka recenzja to ten sam recenzent na niskim wysiłku (useWork.ts), który czyta tylko różnicę; pełna obejmuje też kod, który z niej korzysta. */
const sized = (base: Order, light: boolean): Order => {
  const order = { ...base, text: base.text + instructions(light) };
  return light
    ? { ...order, text: `${order.text}\n\n${t('Quick check: read only the diff of the changed files, do not explore the rest of the project and do not open the browser.', 'Lekka recenzja: przeczytaj tylko różnicę w zmienionych plikach, nie przeglądaj reszty projektu i nie otwieraj przeglądarki.', 'Revisión rápida: lee solo el diff de los archivos cambiados, no explores el resto del proyecto ni abras el navegador.')}` }
    : { ...order, text: `${order.text}\n\n${t('Full review: also check the places in the project that use the changed code.', 'Pełna recenzja: sprawdź też miejsca w projekcie, które korzystają ze zmienionego kodu.', 'Revisión completa: comprueba también los lugares del proyecto que usan el código cambiado.')}` };
};

/** Twój wybór na karcie recenzji. */
export function decide(project: Project, choice: ReviewChoice, now: number): Project {
  const order = project.asking;
  if (!order?.job) return project;
  const next = { ...project, asking: undefined };
  const job = order.job;
  if (choice === 'skip' && !job.checks?.length) return unverified(next, job, now,
    t('No checks, review skipped.', 'Brak sprawdzeń, recenzja pominięta.', 'Sin comprobaciones, revisión omitida.'));
  if (choice === 'skip') return passed(next, job, [job.marks, t('review skipped', 'recenzja pominięta', 'revisión omitida')].filter(Boolean).join(' '), now);
  const light = choice === 'light';
  return { ...next, queue: [...next.queue, sized({ ...order, job: { ...job, light, autoLight: undefined } }, light)] };
}

export function reviewed(project: Project, job: Job, verdict: string, now: number, reviewer: string, last?: Order, worktree?: Worktree): Project {
  const findings = job.findings ?? {};
  const details = (status: string) => Object.values(findings).filter((f) => f.status === status).map((f) => f.detail).join('\n');
  const errors = details('fail');
  const warnings = details('warn');
  // „OK” bez ani jednej wykonanej kontroli to nie recenzja
  const unseen = Object.keys(findings).length > 0 && Object.values(findings).every((f) => f.status === 'skip');
  const ok = !errors && !unseen && /^\W*OK\b/i.test(verdict);
  const blocked = !!errors || /^\W*(FIX|POPRAW)\b/i.test(verdict);
  const report: ReviewReport = {
    status: ok ? (warnings ? 'warn' : 'pass') : blocked ? 'fail' : 'skip',
    reviewer, findings, checks: job.checks ?? [], light: job.light, task: job.task.slice(0, 140), round: job.round,
  };
  const attach = (p: Project) => attachReport(p, report, worktree);
  if (!ok && !blocked) {
    const pending = say(project, 'koordo', YELLOW, unseen ? t('The reviewer could not check anything, so this is not a passed review. Choose how to proceed.', 'Recenzent niczego nie zdołał sprawdzić, więc recenzja nie jest zaliczona. Wybierz, co dalej.', 'El revisor no pudo comprobar nada, así que la revisión no cuenta. Elige cómo continuar.') : t('Missing review verdict. Choose how to proceed.', 'Brak werdyktu recenzenta. Wybierz, co dalej.', 'Falta el veredicto. Elige cómo continuar.'), now);
    if (!last) return attach(pending);
    const asking = { ...last, text: last.text.split(instructions(!!job.light))[0] };
    return attach({ ...pending, asking });
  }
  const marks = [job.marks, `${ok ? '✓' : '✗'} ${t('review', 'recenzja', 'revisión')}`].filter(Boolean).join(' ');
  // po OK zostają uwagi o jakości: idą do koordynatora (albo do Ciebie), a nie od razu do programisty
  const notes = verdict.replace(/^\W*OK\b[\s.:,;!-]*/i, '').trim();
  const remarks = [/^(bez uwag|no (remarks|notes|issues|comments))\W*$/i.test(notes) ? '' : notes, warnings].filter(Boolean).join('\n');
  if (ok) return attach(job.unchecked === undefined ? passed(project, job, marks, now, remarks) : waitForProof(project, job, remarks, now));
  const issues = [errors, blocked && /^\W*OK\b/i.test(verdict) ? '' : verdict].filter(Boolean).join('\n');
  return attach(sendBack(project, job, marks, `${t('Reviewer remarks:', 'Uwagi recenzenta:', 'Observaciones del revisor:')}\n${issues}`, now));
}
