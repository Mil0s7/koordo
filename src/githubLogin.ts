// Logowanie na konto Koordo przez GitHub i łączenie konta z GitHubem. Zgoda jest w przeglądarce, odpowiedź przychodzi na port tego komputera (oauth.rs).
import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import { t } from './i18n.ts';

type Auth = SupabaseClient['auth'];
export type Browser = {
  /** adres powrotu na tym komputerze */
  start: () => Promise<string>;
  open: (url: string) => Promise<unknown>;
  /** parametry z adresu powrotu; pusty tekst po anulowaniu */
  wait: () => Promise<string>;
};

/** `null`: konto bez GitHuba. `alone`: to jedyny sposób logowania, więc nie da się go odłączyć. */
export type Linked = { login: string; alone: boolean } | null;
export function linkedGithub(user: Pick<User, 'identities'> | null | undefined): Linked {
  const all = user?.identities ?? [];
  const found = all.find((i) => i.provider === 'github');
  return found ? { login: String(found.identity_data?.user_name ?? found.identity_data?.email ?? 'GitHub'), alone: all.length < 2 } : null;
}

/** Błąd Supabase albo GitHuba zrozumiałym zdaniem. */
export function explain(code: string | null | undefined, fallback: string): string {
  switch (code) {
    case 'identity_already_exists':
      return t('This GitHub is already connected to another Koordo account. Sign out and use “Sign in with GitHub” to open that account.', 'Ten GitHub jest już połączony z innym kontem Koordo. Wyloguj się i użyj „Zaloguj przez GitHub”, żeby wejść na tamto konto.', 'Este GitHub ya está conectado a otra cuenta de Koordo. Cierra sesión y usa «Iniciar sesión con GitHub» para entrar en esa cuenta.');
    case 'access_denied':
      return t('You did not allow access on GitHub. Nothing changed.', 'Nie wyrażono zgody na GitHubie. Nic się nie zmieniło.', 'No se autorizó el acceso en GitHub. No ha cambiado nada.');
    case 'manual_linking_disabled':
      return t('Connecting accounts is switched off on the Koordo server.', 'Łączenie kont jest wyłączone na serwerze Koordo.', 'La conexión de cuentas está desactivada en el servidor de Koordo.');
    case 'single_identity_not_deletable':
      return t('GitHub is your only way to sign in, so it cannot be disconnected.', 'GitHub to Twój jedyny sposób logowania, więc nie można go odłączyć.', 'GitHub es tu única forma de iniciar sesión, así que no se puede desconectar.');
    case 'provider_email_needs_verification':
      return t('Confirm your e-mail address first, then sign in again.', 'Najpierw potwierdź adres e-mail, a potem zaloguj się ponownie.', 'Confirma primero tu correo y vuelve a iniciar sesión.');
    default:
      return fallback || t('Signing in with GitHub failed.', 'Logowanie przez GitHub nie powiodło się.', 'Falló el inicio de sesión con GitHub.');
  }
}

/** `own`: sesja konta, do którego dołączamy GitHuba; bez niej zwykłe logowanie. `null` po anulowaniu.
 *  `auth` to osobny klient PKCE z pamięcią tylko na to logowanie: zwykłe logowanie i maile z potwierdzeniem działają jak dotąd. */
export async function withGithub(auth: Auth, browser: Browser, own?: Session): Promise<Session | null> {
  const check = (error: { code?: string; message: string } | null) => {
    if (error) throw new Error(explain(error.code, error.message));
  };
  if (own) check((await auth.setSession(own)).error);
  const asked = { provider: 'github' as const, options: { redirectTo: await browser.start(), skipBrowserRedirect: true } };
  const { data, error } = own ? await auth.linkIdentity(asked) : await auth.signInWithOAuth(asked);
  check(error);
  await browser.open(data.url!);
  const query = await browser.wait();
  if (!query) return null;
  const answer = new URLSearchParams(query);
  const code = answer.get('code');
  if (!code) throw new Error(explain(answer.get('error_code') ?? answer.get('error'), answer.get('error_description') ?? ''));
  const done = await auth.exchangeCodeForSession(code);
  check(done.error);
  const session = done.data.session!;
  // łączenie nigdy nie może po cichu przenieść na inne konto
  if (own && session.user.id !== own.user.id) throw new Error(explain('identity_already_exists', ''));
  return session;
}
