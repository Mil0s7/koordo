import { instagramHandler } from './handler.ts';

// The public GET callback has no Supabase session. POSTs verify the user separately.
Deno.serve(instagramHandler({
  url: Deno.env.get('SUPABASE_URL')!,
  admin: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  appId: Deno.env.get('INSTAGRAM_APP_ID'),
  appSecret: Deno.env.get('INSTAGRAM_APP_SECRET'),
  key: Deno.env.get('INSTAGRAM_ENCRYPTION_KEY'),
}));
