import { t } from '../i18n.ts';
import { agentColor } from './posts.ts';
import { ROUNDS } from './review.ts';
import type { Service } from './services.ts';
import { isRole, roleLabel } from './team.ts';
import type { Agent, Config, Host, Tool } from './types.ts';

export type FlowNode = { id: string; title: string; sub: string; x: number; y: number; color?: string; tool?: Tool; service?: Service };
export type FlowEdge = { from: string; to: string; label?: string; back?: 'left' | 'right' };

/** Droga zadania w tym zespole, do narysowania: te same reguły co `applyEvent`, `checked` i `ciResult`. */
export function workflow(config: Config, host?: Host, sentry = false, gitlab = false): { nodes: FlowNode[]; edges: FlowEdge[] } {
  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];
  let row = 0;
  const add = (items: Omit<FlowNode, 'x' | 'y'>[]) => {
    items.forEach((item, i) => nodes.push({ ...item, x: (i - (items.length - 1) / 2) * 230, y: row * 96 }));
    row++;
    return items.map((item) => item.id);
  };
  const node = (a: Agent) => ({ id: a.name, title: a.name, sub: roleLabel(a.role) || t('no role', 'bez roli', 'sin rol'), color: agentColor(config, a.name), tool: a.tool });
  const link = (from: string[], to: string[], label?: string) => from.forEach((a) => to.forEach((b, i) => edges.push({ from: a, to: b, ...(i === 0 && { label }) })));

  const lead = config.agents.find((a) => a.role === config.roles[0]?.name) ?? config.agents[0];
  const coders = config.agents.filter((a) => a !== lead && isRole(a.role, 'programmer'));
  const reviewer = config.agents.find((a) => a !== lead && isRole(a.role, 'reviewer'));
  let last = add([{ id: 'you', title: t('You', 'Ty', 'Tú'), sub: t('you write what to do', 'piszesz, co zrobić', 'escribes qué hacer') }]);
  const step = (items: Omit<FlowNode, 'x' | 'y'>[], label?: string) => {
    const ids = add(items);
    link(last, ids, label);
    last = ids;
  };
  if (lead) step([node(lead)]);
  if (coders.length) {
    step(coders.map(node), t('hands out the task', 'zleca zadanie', 'encarga la tarea'));
    step([{ id: 'checks', title: t('Checks', 'Sprawdzenia', 'Comprobaciones'), sub: t('types, lint, tests, build', 'typy, lint, testy, build', 'tipos, lint, pruebas, build') }]);
    edges.push({ from: 'checks', to: coders[0].name, label: t('fails', 'nie przechodzi', 'falla'), back: 'left' });
    if (reviewer) {
      step([node(reviewer)]);
      edges.push({ from: reviewer.name, to: coders[0].name, label: t(`fix (max ${ROUNDS}×)`, `popraw (max ${ROUNDS}×)`, `corregir (máx ${ROUNDS}×)`), back: 'left' });
    }
  }
  step([{ id: 'ready', title: t('Ready', 'Gotowe', 'Listo'), sub: reviewer && coders.length ? t('summary after review', 'podsumowanie po recenzji', 'resumen tras la revisión') : t('summary for you', 'podsumowanie dla Ciebie', 'resumen para ti') }], reviewer && coders.length ? 'OK' : undefined);
  if (lead && coders.length) edges.push({ from: 'ready', to: lead.name, label: t('report', 'raport', 'informe'), back: 'right' });
  step([{ id: 'github', title: gitlab ? 'GitLab' : 'GitHub', service: gitlab ? 'gitlab' : 'github', sub: t('you click “Send”', '„Wyślij” klikasz Ty', 'pulsas «Enviar» tú') }]);
  if (host) step([{ id: 'host', title: host, service: host === 'Cloudflare' ? 'cloudflare' : 'vercel', sub: t('deploys by itself after push', 'wdraża się sam po pushu', 'se despliega solo tras el push') }]);
  if (host && sentry) {
    step([{ id: 'sentry', title: 'Sentry', service: 'sentry', sub: t('new errors after deployment', 'nowe błędy po wdrożeniu', 'errores nuevos tras desplegar') }]);
    if (lead) edges.push({ from: 'sentry', to: lead.name, label: t('“Fix”: is it serious?', '„Napraw”: czy to poważne?', '«Arreglar»: ¿es grave?'), back: 'left' });
  }
  // testów na GitLabie jeszcze nie śledzimy
  if (coders.length && !gitlab) edges.push({ from: 'github', to: coders[0].name, label: t('tests failed', 'testy padły', 'pruebas fallidas'), back: 'left' });
  return { nodes, edges };
}
