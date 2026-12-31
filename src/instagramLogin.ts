import { t } from './i18n.ts';

export type InstagramResult = { url?: string; issue?: string; username?: string; expires?: number };
export type InstagramRequest = (action: 'start' | 'finish' | 'disconnect' | 'status', args?: { redirect: string; ticket?: string }) => Promise<InstagramResult>;

export class InstagramSetupError extends Error {
  name = 'InstagramSetupError';
}

export function checked(result: InstagramResult) {
  if (result.issue === 'missing' || result.issue === 'setup') throw new InstagramSetupError(t(
    'Instagram login is not enabled on this Koordo server. Ask the administrator to configure the integration.',
    'Logowanie przez Instagram jest wyłączone na tym serwerze Koordo. Poproś administratora o skonfigurowanie integracji.',
    'El inicio de sesión con Instagram no está habilitado en este servidor de Koordo. Pide al administrador que configure la integración.'));
  if (result.issue) throw Error(t('Could not verify the Instagram account. Try again.', 'Nie udało się potwierdzić konta Instagram. Spróbuj ponownie.', 'No se pudo verificar la cuenta de Instagram. Inténtalo de nuevo.'));
  return result;
}

export async function instagramLogin(call: InstagramRequest, browser: {
  start(): Promise<string>;
  open(url: string): Promise<void>;
  wait(): Promise<string>;
  cancel(): Promise<void>;
}, signal: AbortSignal) {
  signal.throwIfAborted();
  const redirect = await browser.start();
  let cancelled = false;
  const cancel = () => { cancelled = true; void browser.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    const { url } = checked(await call('start', { redirect }));
    signal.throwIfAborted();
    if (!url || !url.startsWith('https://www.instagram.com/oauth/authorize?')) throw Error('Invalid Instagram URL');
    await browser.open(url);
    signal.throwIfAborted();
    const query = await browser.wait();
    signal.throwIfAborted();
    if (!query) throw Error(t('Sign-in timed out.', 'Minął czas na logowanie.', 'Se agotó el tiempo.'));
    const params = new URLSearchParams(query);
    const ticket = params.get('ticket');
    if (!ticket || params.has('error')) throw Error(t('Instagram access was not granted.', 'Nie udzielono dostępu do Instagrama.', 'No se concedió acceso a Instagram.'));
    const result = checked(await call('finish', { redirect, ticket }));
    if (!result.username) throw Error('Missing Instagram profile');
    return result;
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!cancelled) await browser.cancel();
  }
}
