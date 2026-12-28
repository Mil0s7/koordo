// Karta w czacie: usługi wykryte w projekcie, do których trzeba się jeszcze zalogować.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Avatar } from './Chat.tsx';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import { icons, SupabaseStep } from './SupabaseStep.tsx';

type Kind = 'github' | 'gitlab' | 'vercel' | 'netlify' | 'cloud' | 'railway' | 'supabase' | 'sentry' | 'resend' | 'stripe';

const signedOut = async (site: 'github' | 'gitlab', folder: string) => {
  if (!(await invoke(site, { folder }))) return false;
  // bez programu nie ma jak się zalogować; o instalację prosi karta z programami (Install.tsx)
  const { cli, account } = await invoke<{ cli: boolean; account: string | null }>('repo_status', { site, folder });
  return cli && !account;
};

/** Każde sprawdzenie: czy projekt tej usługi używa, a my nie mamy do niej dostępu. */
const CHECKS: [Kind, string, (folder: string) => Promise<boolean>][] = [
  ['github', 'GitHub', (folder) => signedOut('github', folder)],
  ['gitlab', 'GitLab', (folder) => signedOut('gitlab', folder)],
  ['vercel', 'Vercel', async (folder) => ((await invoke('vercel', { folder })) !== null || (await invoke('vercel_site', { folder })) !== null) && !(await invoke<boolean>('vercel_logged_in', { folder }))],
  ['netlify', 'Netlify', async (folder) => (await invoke('netlify', { folder })) !== null && !(await invoke<{ loggedIn: boolean }>('netlify_status', { folder })).loggedIn],
  // sam Turnstile nie wymaga logowania, tylko hosting
  ['cloud', 'Cloudflare', async (folder) => (await invoke<{ config: boolean }>('cloudflare', { folder })).config && !(await invoke<{ loggedIn: boolean }>('cloud_status', { folder })).loggedIn],
  ['railway', 'Railway', async (folder) => (await invoke('railway', { folder })) !== null && !(await invoke<{ loggedIn: boolean }>('railway_status', { folder })).loggedIn],
  ['supabase', 'Supabase', async (folder) => {
    const base = await invoke<{ prepared: boolean; linked: unknown }>('supabase_linked', { folder });
    return base.prepared && !base.linked;
  }],
  ['sentry', 'Sentry', async (folder) => !!(await invoke('sentry', { folder })) && !(await invoke<{ loggedIn: boolean }>('sentry_status', { folder })).loggedIn],
  ['resend', 'Resend', async (folder) => {
    const mail = await invoke<{ prepared: boolean; connected: boolean }>('resend_status', { folder });
    return mail.prepared && !mail.connected;
  }],
  ['stripe', 'Stripe', async (folder) => {
    const pay = await invoke<{ prepared: boolean; connected: boolean }>('stripe_status', { folder });
    return pay.prepared && !pay.connected;
  }],
];

// zamknięta karta nie wraca do końca sesji programu
const dismissed = new Set<string>();

/** `open`: karty usług otwarte na czacie; po ich zamknięciu sprawdzamy od nowa. */
export function SignIn({ folder, open, openCard, count }: { folder: string; open: Partial<Record<Kind, number>>; openCard: (kind: Kind) => void; count: (logins: number) => void }) {
  const [missing, setMissing] = useState<Kind[]>([]);
  const [closed, setClosed] = useState(dismissed.has(folder));
  const cards = Object.values(open).filter(Boolean).length;

  useEffect(() => {
    if (closed) return;
    let stale = false;
    // nieudane sprawdzenie (np. brak sieci) nie każe się logować
    Promise.all(CHECKS.map(([kind, , check]) => check(folder).then((needed) => (needed ? kind : null), () => null))).then(
      (found) => !stale && setMissing(found.filter((kind): kind is Kind => !!kind)),
    );
    return () => {
      stale = true;
    };
  }, [folder, cards, closed]);

  // czerwona liczba przy „# ogólny”; po zamknięciu karty znika razem z nią
  useEffect(() => count(closed ? 0 : missing.length), [closed, missing.length, count]);

  const rows = CHECKS.filter(([kind]) => missing.includes(kind) && !open[kind]);
  if (closed || !rows.length) return null;
  return (
    <article className="message">
      <Avatar name="koordo" color="" />
      <div className="body">
        <header>
          <strong>koordo</strong>
        </header>
        <div className="card cloud supabase-card">
          <div className="title">
            {t('Sign-ins needed', 'Trzeba się zalogować', 'Hay que iniciar sesión')}: {rows.length}
            <button title={t('Close', 'Zamknij', 'Cerrar')} aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={() => (dismissed.add(folder), setClosed(true))}>
              ✕
            </button>
          </div>
          {rows.map(([kind, name]) => (
            <SupabaseStep
              key={kind}
              pending
              icon={icons.person}
              title={<><Mark service={kind === 'cloud' ? 'cloudflare' : kind} />{name}</>}
              detail={kind === 'supabase' ? t('Not connected', 'Nie połączono', 'Sin conectar') : t('Not signed in', 'Nie zalogowano', 'Sin iniciar sesión')}
            >
              <button className="action" onClick={() => openCard(kind)}>
                {kind === 'supabase' ? t('Connect', 'Połącz', 'Conectar') : t('Sign in', 'Zaloguj', 'Iniciar sesión')}
              </button>
            </SupabaseStep>
          ))}
        </div>
      </div>
    </article>
  );
}
