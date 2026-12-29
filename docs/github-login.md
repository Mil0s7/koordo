# Sign in with GitHub

Koordo shows "Sign in with GitHub" only when the Supabase project from `remote.json` has the GitHub provider switched on.

1. On GitHub open Settings → Developer settings → OAuth Apps → New OAuth App. Set the authorization callback URL to `https://<project>.supabase.co/auth/v1/callback`.
2. In Supabase open Authentication → Sign In / Providers → GitHub, switch it on and paste the client ID and the client secret. Never put the secret in this repository or in `remote.json`.
3. In the same section switch on **Allow manual linking**. Without it an existing account cannot be connected to GitHub.
4. In Authentication → URL Configuration → Redirect URLs add `http://127.0.0.1:*/account/*`.

The sign-in asks GitHub only for the profile and e-mail address. It gives no access to repositories; publishing code uses the GitHub CLI and its own consent.

## Different e-mail addresses

- Signed in first, then "Connect GitHub": the same account, even when the addresses differ.
- "Sign in with GitHub" with the same confirmed address: Supabase connects it to the existing account.
- "Sign in with GitHub" with a different address: a new, separate account. Accounts are never merged automatically.
