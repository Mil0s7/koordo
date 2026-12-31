// Co dostaje i co oddaje AI, które doradza w galerii starterów.
import { t } from '../i18n.ts';
import { FEATURES, KINDS, STARTERS, type Starter } from './starters.ts';

export type Line = { me?: true; error?: true; text: string };

const catalog = () => STARTERS.map((x) => `${x.id} | ${x.name} | ${t(...KINDS[x.kind])} | ${x.chips.join(', ')} | ${t(...x.blurb)} | ${x.features.map((key) => t(...FEATURES[key]).split(':')[0]).join(', ')}`).join('\n');

/** `before` podajemy na początku rozmowy albo po zmianie AI: wtedy idzie też cała lista i to, co już padło. */
export function advisorPrompt(text: string, before?: Line[], seen?: Starter): string {
  const said = before?.filter((x) => !x.error).map((x) => `${x.me ? 'User' : 'You'}: ${x.text}`).join('\n\n');
  return [
    before && `Help the user choose one of the Koordo starters listed below. Recommend one, at most two alternatives, and say in plain words why. Ask one short question when the goal is unclear. Keep it under 120 words, without jargon. Mention costs or accounts only when they matter. Recommend only starters from the list and always write a starter as its id in backticks, e.g. \`${STARTERS[0].id}\`: the app turns it into a button. If nothing fits, say so and suggest an empty project. Answer in ${t('English', 'Polish', 'Spanish')} unless the user writes in another language.\n\nid | name | category | stack | description | features\n${catalog()}`,
    said && `Conversation so far:\n${said}`,
    seen && `(The user has the page of \`${seen.id}\` open.)`,
    before ? `User: ${text}` : text,
  ].filter(Boolean).join('\n\n');
}

/** Kolejny kawałek odpowiedzi dokleja się do poprzedniego; blok dla programu nie jest do czytania. */
export function answerOf(posts: Line[], data: string): Line[] {
  const text = data.replace(/```koordo[\s\S]*?(```|$)/g, '').trim();
  const last = posts.at(-1);
  if (!text) return posts;
  return last && !last.me && !last.error ? [...posts.slice(0, -1), { text: `${last.text}\n\n${text}` }] : [...posts, { text }];
}
