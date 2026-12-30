import * as s from './state.ts';

/** What this chat waits for right now, as fixed codes. The flow log records every change, so a stuck task shows its last reason. */
export function flowOf(p: s.Project) {
  const working = Object.entries(p.chats).filter(([, chat]) => chat.run !== undefined).map(([name, chat]) => ({ name, run: chat.run, review: !!chat.job?.review }));
  const queue = p.queue.map((order) => ({
    from: order.from, to: order.to,
    waits: p.paused ? 'paused' : p.chats[order.to]?.run !== undefined ? 'agent_busy' : s.heldBy(p, order) ?? 'nothing',
  }));
  const state = Object.entries({
    paused: !!p.paused, checking: !!p.checking, review_choice: !!p.asking, unproven: !!p.unproven, batch: !!p.batch,
    merge: p.merge !== undefined, merge_preview: !!p.mergePreview, merge_checks: !!p.mergeChecks, remote_ci: !!p.ci,
  }).filter(([, on]) => on).map(([name]) => name);
  return { working, queue, state };
}
