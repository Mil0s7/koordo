# Turn on e-mail sending for a Supabase project

## Problem

Without custom SMTP, Supabase Auth sends mail only to members of the project's team, at most two an hour. Anyone else who signs up gets `Email address not authorized`. Fixing it by hand takes three dashboards: Resend, the DNS provider and Supabase.

## What the user sees

A section on the Supabase card, once a project is connected. Steps 1 to 4 are numbered and always visible: finished ones are ticked, later ones dimmed, and the account and the domain can be changed at any point.

1. **Resend**: sign in, or use the existing sign-in. As on the Resend card, this connects the project, so its agents also get the Resend tools. The card says so. "Another account" signs in again, because the domain may be on a different Resend account.
2. **Domain**: pick one from the Resend account or add a new one.
3. **DNS**: "Approve" opens the DNS provider through the Domain Connect link from Resend. Without a link, the card lists the records to copy. The card then checks every 10 seconds while it is open. It can be closed and reopened at any time.
4. **Summary**: Supabase project, sender address and name, current SMTP host if there is one, new hourly limit. Nothing changes in Supabase before "Turn on" is clicked.
5. **Done**: the card shows the active sender.

## When the card opens by itself

In a project that uses Supabase (Windows), the card opens in the chat with the steps already unfolded when:

- the user asks for sign-in e-mails or SMTP; the agent is told to leave this to the card, or
- an agent starts setting up a sending domain in Resend on its own, once per agent run.

It only shows the steps. Nothing is changed without a click.

## Rules

- The key is created with `sending_access`, limited to the chosen domain. It goes from Resend to Supabase inside the Rust process. It never reaches the window, an agent, the chat, a log, the disk or a process argument.
- The Supabase reply contains `smtp_pass`. Rust picks named fields and never forwards the whole reply.
- An existing SMTP server is replaced only if the user confirmed that exact host. If it changed in the meantime, nothing is written.
- If Supabase refuses the change, the new key is deleted. If the outcome is unknown (timeout, 5xx), the key is kept, because Supabase may already be using it, and the card names the key and asks the user to check.
- Enabling SMTP through the API leaves the limit at 2 e-mails an hour, so a lower limit is raised to 30. A higher one is left alone.
- E-mail confirmation and the site address are never changed. A `localhost` site address gets a warning, because links in the e-mails would lead there.
- These commands are not available from a phone or the online browser.

## Limits of the first version

- Resend only.
- Windows only: Koordo can read the Supabase CLI sign-in only there. The section is hidden elsewhere.
- The Supabase CLI must be signed in to an account that has the project.

## Testing

Unit tests run the whole order against fake replies: success, unverified domain, changed host, refusal, unknown outcome, limit. A final manual run uses the real `koordo` project and a sign-up from an address outside the team.
