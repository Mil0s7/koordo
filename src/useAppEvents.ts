import { invoke } from './invoke.ts';
import { useEffect } from 'react';
import type { Site } from './GitHub.tsx';
import { t } from './i18n.ts';
import * as s from './state.ts';
import type { SetCard, SetState, Update } from './useWork.ts';
import { web } from './web.ts';
import { setEditor, type Editor } from './editors.ts';

/** Zdarzenia z kart w czacie, które zmieniają stan; z przeglądarki idą do komputera. */
export function useAppEvents({ setState, update, setAccounts, setSettings, card, loginDone, latest }: {
  setState: SetState;
  update: Update;
  setAccounts: React.Dispatch<React.SetStateAction<s.Accounts>>;
  setSettings: (page: 'opencode') => void;
  card: SetCard;
  loginDone: (from: string, service: string, connected: boolean) => void;
  latest: React.RefObject<s.State | undefined>;
}) {
  // „Ponów” pod błędem agenta: to samo zlecenie wraca do kolejki
  useEffect(() => {
    if (web) return;
    const again = (e: Event) => {
      const post = (e as CustomEvent<s.Post>).detail;
      setState((st) => st && { ...st, projects: st.projects.map((p) => {
        if (post.resume && p.posts.includes(post)) return s.unpause(p);
        const order = p.posts.includes(post) ? s.retryOrder(p, post) : undefined;
        if (!order) return p;
        // po kliknięciu przycisk znika, bo sprawa jest obsłużona
        const cleared = s.isFailure(post) || post.retry ? { ...p, posts: p.posts.map((x) => (x === post ? { ...x, retry: undefined, color: s.MUTED } : x)) } : p;
        // adresat mógł zniknąć z zespołu przez zmianę koordynatora: przekaż tę samą pracę następcy jego roli
        if (!p.config.agents.some((a) => a.name === order.to)) {
          const heir = s.successor(p, order);
          if (heir) {
            const moved = s.transfer(order, heir);
            return s.say({ ...cleared, queue: [...cleared.queue, moved] }, 'koordo', s.YELLOW, t(`${order.to} is no longer on the team. Handing the task to @${heir.name} (${s.roleLabel(heir.role)}).`, `${order.to} nie ma już w zespole. Przekazuję zadanie do @${heir.name} (${s.roleLabel(heir.role)}).`, `${order.to} ya no está en el equipo. Paso la tarea a @${heir.name} (${s.roleLabel(heir.role)}).`), Date.now());
          }
          const team = p.config.agents.map((a) => a.name).join(', ');
          return s.say(cleared, 'koordo', s.YELLOW, t(`${order.to} is no longer on the team, so this task has no addressee. Write it to one of: ${team}.`, `${order.to} nie ma już w zespole, więc to zadanie nie ma adresata. Napisz je do jednego z: ${team}.`, `${order.to} ya no está en el equipo, así que esta tarea no tiene destinatario. Escríbela a uno de estos: ${team}.`), Date.now());
        }
        return s.unpause({ ...cleared, queue: [...p.queue, order] });
      }) });
    };
    const recover = (e: Event) => {
      const run = (e as CustomEvent<number>).detail;
      setState((st) => st && { ...st, projects: st.projects.map((p) => s.retryWithoutBrowser(p, run, Date.now())) });
    };
    // po wyczerpanym limicie to samo zadanie idzie do wybranego z zespołu
    const handover = (e: Event) => {
      const { post, to } = (e as CustomEvent<{ post: s.Post; to: string }>).detail;
      setState((st) => st && { ...st, projects: st.projects.map((p) => {
        const order = p.posts.includes(post) ? s.retryOrder(p, post) : undefined;
        const agent = p.config.agents.find((a) => a.name === to);
        if (!order || !agent) return p;
        const cleared = { ...p, posts: p.posts.map((x) => (x === post ? { ...x, retry: undefined, color: s.MUTED } : x)) };
        const said = s.say(cleared, 'koordo', s.YELLOW, t(`Handing the task to @${to}.`, `Przekazuję zadanie @${to}.`, `Paso la tarea a @${to}.`), Date.now());
        return s.unpause({ ...said, queue: [...said.queue, s.transfer(order, agent)] });
      }) });
    };
    // logowanie kończy się w przeglądarce albo w terminalu, a wynik widać po ponownym sprawdzeniu konta
    const login = (e: Event) => {
      const tool = (e as CustomEvent<s.Tool>).detail;
      // OpenCode pyta o dostawcę, a wybiera się go w ustawieniach
      if (tool === 'opencode') return setSettings('opencode');
      const say = (color: string, text: string) => setState((st) => st && { ...st, projects: st.projects.map((p, i) => (i === st.current ? s.say(p, 'koordo', color, text, Date.now()) : p)) });
      say(s.MUTED, t(`Finish signing in to ${s.TITLES[tool]} in the window that opens.`, `Dokończ logowanie do ${s.TITLES[tool]} w oknie, które się otworzy.`, `Termina de iniciar sesión en ${s.TITLES[tool]} en la ventana que se abre.`));
      void invoke<boolean>('agent_login', { tool })
        .then(async (done) => {
          const account = await invoke<s.Account>('account', { tool });
          setAccounts((a) => ({ ...a, [tool]: account }));
          if (done && account.loggedIn) say(s.MUTED, t(`Signed in to ${s.TITLES[tool]}. You can retry the task.`, `Zalogowano do ${s.TITLES[tool]}. Możesz ponowić zadanie.`, `Sesión iniciada en ${s.TITLES[tool]}. Puedes reintentar la tarea.`));
        })
        .catch((error) => say(s.YELLOW, String(error)));
    };
    window.addEventListener('agent-login', login);
    window.addEventListener('retry', again);
    window.addEventListener('handover', handover);
    window.addEventListener('retry-without-browser', recover);
    return () => {
      window.removeEventListener('agent-login', login);
      window.removeEventListener('retry', again);
      window.removeEventListener('handover', handover);
      window.removeEventListener('retry-without-browser', recover);
    };
  }, []);

  // karta recenzji i przełącznik „pytaj” z panelu zespołu
  useEffect(() => {
    if (web) return;
    const choose = (e: Event) => {
      const { folder, choice } = (e as CustomEvent<{ folder: string; choice: s.ReviewChoice }>).detail;
      update(folder, (p) => s.unpause(s.decide(p, choice, Date.now())));
    };
    const mode = (e: Event) => {
      const { folder, ...mode } = (e as CustomEvent<{ folder: string } & Pick<s.Project, 'ask' | 'fresh'>>).detail;
      update(folder, (p) => mode.fresh && !p.memory?.enabled
        ? s.say({ ...p, ...mode }, 'koordo', s.MUTED, t('A new conversation for each task works best with project memory on. You will find it in the project menu (…).', 'Nowa rozmowa do każdego zlecenia działa najlepiej z włączoną pamięcią projektu. Znajdziesz ją w menu projektu (…).', 'Una conversación nueva para cada tarea funciona mejor con la memoria del proyecto activada. Está en el menú del proyecto (…).'), Date.now())
        : { ...p, ...mode });
    };
    const merge = (e: Event) => {
      const { folder, branch } = (e as CustomEvent<{ folder: string; branch: string }>).detail;
      update(folder, (p) => s.mergeNow(p, branch));
    };
    const prove = (e: Event) => update((e as CustomEvent<string>).detail, (p) => s.proveNow(p, Date.now()));
    window.addEventListener('prove', prove);
    window.addEventListener('task-merge', merge);
    window.addEventListener('review', choose);
    window.addEventListener('review-mode', mode);
    return () => {
      window.removeEventListener('prove', prove);
      window.removeEventListener('task-merge', merge);
      window.removeEventListener('review', choose);
      window.removeEventListener('review-mode', mode);
    };
  }, [update]);

  // po pushu z karty śledzimy testy GitHuba (GitLaba jeszcze nie), także gdy karta już zniknęła
  useEffect(() => {
    if (web) return;
    const pushed = (e: Event) => {
      const { site, folder, sha, title } = (e as CustomEvent<{ site: Site; folder: string; sha: string; title: string }>).detail;
      // wysłane zmiany mają już swój opis w historii
      const done = `✓ ${site === 'gitlab' ? 'GitLab' : 'GitHub'}: ${t(`sent “${title}”`, `wysłane „${title}”`, `envió “${title}”`)}`;
      update(folder, (p) => ({ ...s.say(p, 'koordo', s.YELLOW, done, Date.now()), commits: [], ready: p.ready?.filter((kind) => kind !== 'github' && !(p.auto === 'Cloudflare' && kind === 'cloud')), ...(site === 'github' && { ci: { sha, since: Date.now() } }) }));
    };
    window.addEventListener('pushed', pushed);
    // klucze z .env są tylko u Ciebie: budowanie z GitHuba ich nie widzi, a wdrożenie z Koordo tak
    const keys = (e: Event) => {
      const { folder } = (e as CustomEvent<{ folder: string }>).detail;
      void invoke<string[]>('cloud_env_names', { folder }).then(async (names) => {
        if (!names.length) return;
        // tylko gdy użytkownik włączył „Wdrażaj po pushu”; inaczej deploy jest jego decyzją i dostaje podpowiedź w karcie
        if (latest.current?.projects.find((p) => p.config.folder === folder)?.auto !== 'Cloudflare') {
          card(folder, 'cloud', true);
          return;
        }
        update(folder, (p) => s.say(p, 'koordo', s.YELLOW, t(
          `Cloudflare builds from GitHub without your keys from .env (${names.join(', ')}). When it finishes I deploy again from here so they reach the site.`,
          `Cloudflare buduje z GitHuba bez Twoich kluczy z .env (${names.join(', ')}). Gdy skończy, wdrożę jeszcze raz stąd, żeby trafiły na stronę.`,
          `Cloudflare compila desde GitHub sin tus claves de .env (${names.join(', ')}). Cuando termine, despliego de nuevo desde aquí para que lleguen al sitio.`,
        ), Date.now()));
        await invoke('cloud_wait_build', { folder });
        const result = await invoke<{ ok: boolean; log: string }>('cloud_deploy', { folder })
          .catch((error) => ({ ok: false, log: String(error) }));
        if (result.ok) window.dispatchEvent(new CustomEvent('deployed', { detail: { folder, keys: true } }));
        else update(folder, (p) => s.say(p, 'koordo', s.RED, `${t('Cloudflare: the deployment with your keys failed', 'Cloudflare: wdrożenie z Twoimi kluczami nie wyszło', 'Cloudflare: el despliegue con tus claves falló')}\n${result.log.slice(-400)}`, Date.now()));
      }, () => {});
    };
    window.addEventListener('pushed', keys);
    // hosting podłączony do repozytorium; po panelu Cloudflare następny krok to wysyłka, więc od razu karta GitHub
    const connected = (event: Event) => {
      const { folder, host = 'Cloudflare', enabled = true } = (event as CustomEvent<{ folder: string; host?: s.Host; enabled?: boolean }>).detail;
      update(folder, (p) => enabled ? { ...p, auto: host } : p.auto === host ? { ...p, auto: undefined } : p);
      if (host === 'Cloudflare' && enabled) card(folder, 'github', true);
    };
    window.addEventListener('connected', connected);
    // ręczne wdrożenie też zostawia ślad na czacie, jak wysyłka
    const deployed = (event: Event) => {
      const { folder, keys } = (event as CustomEvent<{ folder: string; keys?: boolean }>).detail;
      const done = keys ? t('deployed with your keys from .env', 'wdrożone z kluczami z .env', 'desplegado con tus claves de .env') : t('deployed', 'wdrożone', 'desplegado');
      update(folder, (p) => ({ ...s.say(p, 'koordo', s.YELLOW, `✓ Cloudflare: ${done}`, Date.now()), ready: p.ready?.filter((kind) => kind !== 'cloud') }));
    };
    window.addEventListener('deployed', deployed);
    // wynik aktualizacji technologii zostaje w historii, jak wdrożenie
    const techUpdated = (event: Event) => {
      const { folder, ok, text, items, phase, log } = (event as CustomEvent<{ folder: string; ok: boolean; text: string; items: s.TechItem[]; phase: 'update' | 'checks'; log: string }>).detail;
      update(folder, (p) => {
        const said = s.say(p, 'koordo', ok ? s.YELLOW : s.RED, text, Date.now());
        // błąd niesie zlecenie naprawy, więc ten wpis ma własny przycisk „Napraw”
        const order = ok ? undefined : s.techFixOrder(p, items, phase, log);
        return order ? { ...said, posts: said.posts.map((post, i) => (i === said.posts.length - 1 ? { ...post, retry: order, fix: true } : post)) } : said;
      });
    };
    window.addEventListener('tech-updated', techUpdated);
    // „Napraw” z karty aktualizacji
    const techFix = (event: Event) => {
      const { folder, items, phase, log } = (event as CustomEvent<{ folder: string; items: s.TechItem[]; phase: 'update' | 'checks'; log: string }>).detail;
      update(folder, (p) => s.techFix(p, items, phase, log, Date.now()));
    };
    window.addEventListener('tech-fix', techFix);
    // wynik sprawdzenia błędów w Sentry z paska bocznego
    const sentry = (event: Event) => {
      const { folder, issues, error } = (event as CustomEvent<{ folder: string; issues?: s.SentryIssue[]; error?: string }>).detail;
      const now = Date.now();
      update(folder, (p) => (error ? s.say(p, 'koordo', s.RED, `✗ Sentry: ${error}`, now) : s.sentryPost(p, issues ?? [], now)));
    };
    window.addEventListener('sentry', sentry);
    // „Napraw” pod błędem: ślad stosu z Sentry i zadanie dla programisty
    const fix = (event: Event) => {
      const { folder, issues } = (event as CustomEvent<{ folder: string; issues: s.SentryIssue[] }>).detail;
      void Promise.all(issues.map((i) => invoke<string>('sentry_trace', { folder, id: i.id ?? '' }).catch(() => '')))
        .then((traces) => update(folder, (p) => s.sentryFix(p, issues, traces, Date.now())));
    };
    window.addEventListener('sentry-fix', fix);
    // nowy projekt Sentry: koordynator wpina jego klucz w kod
    const created = (event: Event) => {
      const { folder, dsn } = (event as CustomEvent<{ folder: string; dsn: string }>).detail;
      update(folder, (p) => s.sentryWire(p, dsn, Date.now()));
    };
    window.addEventListener('sentry-created', created);
    const netlify = (event: Event) => update((event as CustomEvent<string>).detail, (p) => s.netlifySetup(p, Date.now()));
    window.addEventListener('netlify-setup', netlify);
    // projekt Supabase wybrany albo założony na karcie
    const linked = (event: Event) => {
      const { folder, name, created } = (event as CustomEvent<{ folder: string; name: string; created: boolean }>).detail;
      // połączenie włącza agentom narzędzia Supabase dla tego jednego projektu (wyłączysz w pasku bocznym)
      update(folder, (p) => ({
        ...s.say(p, 'koordo', s.YELLOW, `✓ Supabase: ${created ? t('created and connected', 'założono i połączono', 'creado y conectado') : t('connected', 'połączono', 'conectado')} “${name}”`, Date.now()),
        config: { ...p.config, mcp: [...new Set([...p.config.mcp, 'supabase'])] },
      }));
      loginDone(folder, 'supabase', true);
    };
    window.addEventListener('supabase-linked', linked);
    const actions = (event: Event) => {
      const { folder, text } = (event as CustomEvent<{ folder: string; text: string }>).detail;
      update(folder, (p) => s.say(p, 'koordo', s.YELLOW, text, Date.now()));
    };
    window.addEventListener('actions-done', actions);
    // serwery z dostępem do całego konta: działają dopiero po włączeniu na karcie
    const access = (service: string) => (event: Event) => {
      const { folder, enabled } = (event as CustomEvent<{ folder: string; enabled: boolean }>).detail;
      update(folder, (p) => {
        const mcp = p.config.mcp.filter((name) => name !== service && name !== `!${service}`);
        if (enabled) mcp.push(service);
        return { ...p, config: { ...p.config, mcp } };
      });
    };
    const googleAccess = access('gcloud'), amplifyAccess = access('amplify');
    window.addEventListener('gcloud-access', googleAccess);
    window.addEventListener('amplify-access', amplifyAccess);
    // serwer Firebase włącza się sam, więc wyłączenie trzeba zapisać wprost
    const firebaseAccess = (event: Event) => {
      const { folder, enabled } = (event as CustomEvent<{ folder: string; enabled: boolean }>).detail;
      update(folder, (p) => ({ ...p, config: { ...p.config, mcp: [...p.config.mcp.filter((name) => name !== 'firebase' && name !== '!firebase'), enabled ? 'firebase' : '!firebase'] } }));
    };
    window.addEventListener('firebase-access', firebaseAccess);
    const editorAccess = (event: Event) => {
      const { folder, editor, enabled } = (event as CustomEvent<{ folder: string; editor: Editor; enabled: boolean }>).detail;
      update(folder, (p) => ({
        ...p,
        config: { ...p.config, mcp: setEditor(p.config.mcp, editor, enabled) },
      }));
    };
    window.addEventListener('editor-access', editorAccess);
    const assetsReady = (event: Event) => {
      const { folder } = (event as CustomEvent<{ folder: string }>).detail;
      update(folder, p => s.assetsReady(p, Date.now()));
    };
    window.addEventListener('roblox-assets-ready', assetsReady);
    const signedIn = (event: Event) => {
      const { folder, service, title } = (event as CustomEvent<{ folder: string; service: string; title: string }>).detail;
      // Higgsfield wydaje kredyty, więc samo logowanie nie daje dostępu: praca czeka na „Włącz” na karcie (`shared` w projects.ts)
      if (service === 'higgsfield') {
        update(folder, (p) => {
          const next = s.say(p, 'koordo', s.YELLOW, `✓ ${title}: ${t('connected', 'połączono', 'conectado')}`, Date.now());
          return p.config.mcp.includes(service) ? s.loginDone(next, service, true) : next;
        });
        return;
      }
      update(folder, (p) => ({
        ...s.say(p, 'koordo', s.YELLOW, `✓ ${title}: ${t('connected', 'połączono', 'conectado')}`, Date.now()),
        config: { ...p.config, mcp: [...new Set([...p.config.mcp, service])] },
      }));
      loginDone(folder, service, true);
    };
    window.addEventListener('oauth-linked', signedIn);
    const cloud = (event: Event) => {
      const { folder } = (event as CustomEvent<{ folder: string }>).detail;
      update(folder, (p) =>
        p.config.mcp.includes('cloudflare')
          ? p
          : { ...s.say(p, 'koordo', s.YELLOW, `✓ Cloudflare: ${t('agents got its MCP tools', 'agenci dostali narzędzia MCP', 'los agentes tienen sus herramientas MCP')}`, Date.now()), config: { ...p.config, mcp: [...p.config.mcp, 'cloudflare'] } },
      );
    };
    window.addEventListener('cloud-signed-in', cloud);
    return () => {
      window.removeEventListener('sentry', sentry);
      window.removeEventListener('sentry-fix', fix);
      window.removeEventListener('sentry-created', created);
      window.removeEventListener('netlify-setup', netlify);
      window.removeEventListener('supabase-linked', linked);
      window.removeEventListener('actions-done', actions);
      window.removeEventListener('oauth-linked', signedIn);
      window.removeEventListener('gcloud-access', googleAccess);
      window.removeEventListener('amplify-access', amplifyAccess);
      window.removeEventListener('firebase-access', firebaseAccess);
      window.removeEventListener('editor-access', editorAccess);
      window.removeEventListener('roblox-assets-ready', assetsReady);
      window.removeEventListener('cloud-signed-in', cloud);
      window.removeEventListener('pushed', pushed);
      window.removeEventListener('pushed', keys);
      window.removeEventListener('connected', connected);
      window.removeEventListener('deployed', deployed);
      window.removeEventListener('tech-updated', techUpdated);
      window.removeEventListener('tech-fix', techFix);
    };
  }, [update]);
}
