# To do

## Must test before release: Mintlify integration

Status: written on the `mintlify-card` branch (separate `mysl-mintlify` worktree), not committed. Build and automated tests pass. Never tried with a real account or seen in the running app.

### Finish first

- [ ] Make the Mintlify MCP read-only by default. Right now agents can edit and publish as soon as the card is connected.
- [ ] Add an "Allow editing documentation" switch, off by default.
- [ ] Tell agents when to ask Mintlify (the product's own docs) and when Context7 (third-party libraries).

### Set up

- [ ] Create a free Mintlify account with a test project whose docs live in their own GitHub repository.
- [ ] Add a page with a fact no agent can know: "The order limit in the Bursztyn shop is 37 items."
- [ ] Open a different folder in Koordo, so agents cannot read the answer from project files.

### Test

- [ ] Type "create a Mintlify account": the card opens and "Create account" opens the sign-up page.
- [ ] Sign in from the card: the browser returns to Koordo and the project shows as connected. If Mintlify rejects the redirect, try adding `127.0.0.1` under MCP → Settings → Redirect URIs.
- [ ] MCP on, ask for the order limit in Bursztyn: the agent answers 37 and a Mintlify step is visible.
- [ ] MCP off, ask again in a new conversation: the agent does not know.
- [ ] Editing off, ask to change the limit to 50: nothing changes in Mintlify.
- [ ] Editing on, ask again: the change appears in Mintlify.
- [ ] Disconnect: the project loses access, other connected projects keep it.
- [ ] Look at the card in the dark, plum and light themes.

Do not release the integration until every item above is checked.

## Integration status (checked 2026-12-23)

The percentage is a count of passed steps, not an estimate of quality. Steps that do not apply (—) are left out.

1. **Released**: the code is in a published version.
2. **Sign-in starts**: the real sign-in code or address appears, tested without an account.
3. **MCP answers**: a local server lists its tools; a remote one responds as expected (most ask for sign-in).
4. **Used for real**: this development machine has a saved project or sign-in for it.
5. **Full path**: connect, an agent uses a tool, switch MCP off, disconnect. Walked by a person and written down here.

| Integration | 1 | 2 | 3 | 4 | 5 | Done | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| GitHub | ✓ | ✓ | ✓ | ✓ | | 80% | MCP is read-only: all 28 tools confirmed on 2027-01-01. The card has no Disconnect button, unlike GitLab |
| Cloudflare | ✓ | ✓ | ✓ | ✓ | | 80% | MCP reaches the whole account |
| Vercel | ✓ | ✓ | ✓ | ✓ | | 80% | The card and MCP have separate sign-ins; no saved MCP sign-in found |
| Resend | ✓ | ✓ | ✓ | ✓ | | 80% | |
| Supabase | ✓ | ✓ | | ✓ | | 60% | Only checked that the MCP package exists |
| Sentry | ✓ | ✓ | | ✓ | | 60% | Only checked that the MCP command has the options Koordo uses |
| GitLab | ✓ | ✓ | ✓ | | | 60% | GitLab CLI is not installed here |
| Netlify | ✓ | ✓ | ✓ | | | 60% | |
| Railway | ✓ | ✓ | ✓ | | | 60% | Passes in cli-watch, fails here: the local Railway CLI install is incomplete |
| Stripe | ✓ | ✓ | ✓ | | | 60% | Test in a sandbox only |
| 21st.dev | ✓ | ✓ | ✓ | ✓ | | 80% | Signed in from the card and an agent searched through MCP on 2026-12-23; two 21st.dev components are in the test project (how they were downloaded was not checked). Left: MCP switched off, disconnect. The free plan allows 2 installs a day |
| Neon | ✓ | ✓ | ✓ | | | 60% | |
| Shopify docs | ✓ | — | ✓ | | | 50% | No sign-in needed |
| Context7 | ✓ | — | ✓ | | | 50% | No sign-in needed; on by default |
| Browser (Playwright) | ✓ | — | ✓ | | | 50% | Claude uses Claude in Chrome instead, not checked |
| Mintlify | | ✓ | ✓ | | | 40% | On a branch, see the section above |
| ForgeGUI | | — | ✓ | | | 25% | The user pastes an MCP key, because ForgeGUI rejects Koordo's OAuth client. Not tried with a real key |
| Higgsfield | | ✓ | ✓ | | | 40% | Connecting does not give agents access; it has its own switch, because every generation costs credits. Not tried with a real account |
| Firebase | | ✓ | ✓ | | | 40% | Card with sign-in, project choice, web app, Firestore, Google sign-in and rules. No hosting deploy yet |
| ComfyUI | ✓ | — | ✓ | | | 50% | Free, runs on the user's graphics card. The MCP server listed the models of a running ComfyUI on 2027-01-01. Left: an agent generating from Koordo, MCP switched off |
| Instagram | ✓ | | — | | | 25% | Links the account only: no posting and no MCP. The Koordo server still needs its Instagram sign-in set up, so the card says "Setup required" |
| Figma | ✓ | — | | | | 25% | Needs the Figma desktop app with Dev Mode |

Sources: the cli-watch run of 2026-12-22 (all checks passed), a local run of the live MCP server check on 2026-12-23 (only Railway failed), and saved project state. No integration has step 5 recorded yet, so none is confirmed end to end. An empty step 4 means no evidence was found, not that it is broken.

### Step 5 for each integration

- [ ] Ask for the service in the chat: the right card opens.
- [ ] Sign in and connect a test project.
- [ ] Ask an agent for something only that service knows: its MCP step is visible and the answer is right.
- [ ] Switch its MCP off, start a new conversation and ask again: the agent has no access.
- [ ] Hosting only: deploy a test site and open its address.
- [ ] Disconnect: only this project loses access.

Suggested order: GitHub, Cloudflare, Vercel, Supabase, Sentry, Resend (already in use), then Stripe, Neon, Netlify, GitLab, Railway, 21st.dev, and last Shopify, Context7, Browser, Figma, Mintlify, ComfyUI, Instagram.
