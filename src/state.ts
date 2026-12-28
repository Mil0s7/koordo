// Cała logika okna bez Reacta, żeby dała się testować: `node --test src/state.test.ts`.
// Kod leży w state/; tu jest jedno miejsce, z którego importuje reszta programu.

export * from './state/types.ts';
export * from './state/services.ts';
export * from './state/updates.ts';
export * from './state/usage.ts';
export * from './state/folders.ts';
export * from './state/layout.ts';
export * from './state/posts.ts';
export * from './state/projects.ts';
export * from './state/accounts.ts';
export * from './state/wants.ts';
export * from './state/queue.ts';
export * from './state/fixes.ts';
export * from './state/prompts.ts';
export * from './state/answers.ts';
export * from './state/review.ts';
export * from './state/team.ts';
export * from './state/notes.ts';
export * from './state/workflow.ts';
export * from './state/reports.ts';
