import type { SupabaseClient } from '@supabase/supabase-js';
import { t } from './i18n.ts';

export const providers = { github: 'GitHub', google: 'Google', gitlab: 'GitLab', discord: 'Discord' } as const;
export type Provider = keyof typeof providers;

export async function accountLogin(provider: Provider, auth: SupabaseClient['auth'], browser: {
  start(): Promise<string>;
  open(url: string): Promise<void>;
  wait(): Promise<string>;
  cancel(): Promise<void>;
}, signal: AbortSignal) {
  signal.throwIfAborted();
  const redirectTo = await browser.start();
  const cancel = () => void browser.cancel();
  signal.addEventListener('abort', cancel);
  try {
    signal.throwIfAborted();
    const { data, error } = await auth.signInWithOAuth({ provider, options: { redirectTo, skipBrowserRedirect: true } });
    if (error) throw error;
    signal.throwIfAborted();
    await browser.open(data.url);
    const query = await browser.wait();
    signal.throwIfAborted();
    if (!query) throw new Error(t('Sign-in timed out. Try again.', 'Minął czas na logowanie. Spróbuj ponownie.', 'Se agotó el tiempo. Inténtalo de nuevo.'));
    const params = new URLSearchParams(query);
    const code = params.get('code');
    if (!code || params.has('error')) throw new Error(t('Sign-in was not completed.', 'Nie ukończono logowania.', 'No se completó el inicio de sesión.'));
    const result = await auth.exchangeCodeForSession(code);
    if (result.error) throw result.error;
    signal.throwIfAborted();
    return result.data.session;
  } finally {
    signal.removeEventListener('abort', cancel);
    await browser.cancel();
  }
}
