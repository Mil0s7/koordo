import { metaHandler } from './handler.ts';

Deno.serve(metaHandler({
  url: Deno.env.get('SUPABASE_URL')!,
  admin: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  appId: Deno.env.get('META_APP_ID'),
  appSecret: Deno.env.get('META_APP_SECRET'),
  configId: Deno.env.get('META_LOGIN_CONFIG_ID'),
  key: Deno.env.get('META_ENCRYPTION_KEY'),
}));
