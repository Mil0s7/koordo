/** Sealed by the computer: DPAPI on Windows (vault.rs), the system keyring elsewhere (keyring.rs). */
const SEALED = /^koordo-(dpapi|keyring)-v1:/;

/** Desktop WebView only. Never replace the old value before a successful seal. */
export function protectedStorage(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  transform: (text: string, seal: boolean) => Promise<string>,
) {
  return {
    async getItem(key: string) {
      const current = storage.getItem(key);
      if (current === null) return null;
      if (SEALED.test(current)) return transform(current, false);
      const sealed = await transform(current, true);
      if (storage.getItem(key) === current) storage.setItem(key, sealed);
      return current;
    },
    async setItem(key: string, text: string) {
      storage.setItem(key, await transform(text, true));
    },
    removeItem(key: string) { storage.removeItem(key); },
  };
}

/** Shared by LAN and Realtime. Project membership comes from the desktop state. */
const readOnly = new Set(['github', 'gitlab', 'vercel', 'cloudflare', 'project_icon', 'supabase_linked', 'resend_status', 'stripe_status', 'magic_status', 'mintlify_status']);
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const optionalText = (value: unknown) => value == null || typeof value === 'string';

export function allowed(body: unknown, open: (folder: string) => boolean): boolean {
  if (!record(body) || ('cmd' in body) === ('act' in body)) return false;
  const { cmd, act, args } = body;
  if (typeof cmd === 'string') {
    return readOnly.has(cmd) && record(args) && Object.keys(args).length === 1 &&
      typeof args.folder === 'string' && open(args.folder);
  }
  if (!Array.isArray(args)) return false;
  const [folder, text, images, agent, note, reply] = args;
  if (act === 'lang') return args.length === 1 && ['en', 'pl', 'es'].includes(folder);
  if (typeof folder !== 'string' || !open(folder)) return false;
  switch (act) {
    case 'stop':
    case 'dismiss':
      return args.length === 1;
    case 'answer':
      return args.length === 3 && typeof text === 'string' && typeof images === 'string';
    case 'send':
      return args.length <= 6 && typeof text === 'string' && !!text.trim() &&
        (images == null || (Array.isArray(images) && images.length === 0)) &&
        optionalText(agent) && optionalText(note) &&
        (reply == null || (record(reply) && typeof reply.author === 'string' && typeof reply.text === 'string'));
    default:
      return false;
  }
}

export function channelSpec(user: string): [string, { config: { private: true } }] {
  if (!user) throw new Error('Missing account');
  return ['user:' + user, { config: { private: true } }];
}
