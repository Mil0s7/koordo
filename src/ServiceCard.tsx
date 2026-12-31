// Karta jednej usługi (logowanie, wybór projektu, wdrożenie). Stoi w czacie albo w oknie MCP.
import { Amplify } from './Amplify.tsx';
import { useObservedCard } from './useObservedCard.ts';
import { Blender } from './Blender.tsx';
import { enabledEditor } from './editors.ts';
import { ComfyUI } from './ComfyUI.tsx';
import { Cloud } from './Cloud.tsx';
import { Firebase } from './Firebase.tsx';
import { GoogleCloud } from './GoogleCloud.tsx';
import { GitHub } from './GitHub.tsx';
import { Netlify } from './Netlify.tsx';
import { OAuthCard } from './OAuthCard.tsx';
import { Railway } from './Railway.tsx';
import { Roblox } from './Roblox.tsx';
import { Sentry } from './Sentry.tsx';
import type { Project } from './state.ts';
import { Supabase } from './Supabase.tsx';
import { MergeCard } from './ProjectMerge.tsx';
import { Update } from './Update.tsx';
import { Vercel } from './Vercel.tsx';

export const CARDS = ['cloud', 'vercel', 'netlify', 'update', 'sentry', 'railway', 'resend', 'stripe', 'magic', 'neon', 'meshy', 'forgegui', 'higgsfield', 'supabase', 'gitlab', 'github', 'roblox', 'blender', 'comfyui', 'gcloud', 'amplify', 'firebase', 'merge'] as const;
export type Card = (typeof CARDS)[number];

export function ServiceCard({ kind, project, openCard, close }: { kind: Card; project: Project; openCard: (kind: Card) => void; close: () => void }) {
  const { folder, mcp } = project.config;
  useObservedCard(folder, kind);
  const openGithub = () => openCard('github');
  const busy = project.config.agents.some((a) => project.chats[a.name]?.run !== undefined) || !!project.checking;
  switch (kind) {
    case 'merge': return <MergeCard close={close} />;
    case 'gcloud': return <GoogleCloud folder={folder} enabled={mcp.includes('gcloud')} close={close} />;
    case 'amplify': return <Amplify folder={folder} enabled={mcp.includes('amplify')} openRepo={openCard} close={close} />;
    case 'firebase': return <Firebase folder={folder} enabled={!mcp.includes('!firebase')} close={close} />;
    case 'cloud': return <Cloud folder={folder} auto={project.auto === 'Cloudflare'} mcpEnabled={mcp.includes('cloudflare')} busy={busy} close={close} />;
    case 'vercel': return <Vercel folder={folder} openGithub={openGithub} busy={busy} close={close} />;
    case 'netlify': return <Netlify folder={folder} busy={busy} openGithub={openGithub} close={close} />;
    case 'update': return <Update folder={folder} close={close} />;
    case 'sentry': return <Sentry folder={folder} busy={busy || (!project.paused && project.queue.length > 0)} close={close} />;
    case 'railway': return <Railway folder={folder} busy={busy} close={close} />;
    case 'supabase': return <Supabase folder={folder} close={close} />;
    case 'gitlab': return <GitHub site="gitlab" folder={folder} commits={project.commits} busy={busy} close={close} />;
    case 'github': return <GitHub site="github" folder={folder} commits={project.commits} auto={project.auto} busy={busy} close={close} />;
    case 'blender': return <Blender folder={folder} enabled={enabledEditor(mcp, kind)} close={close} />;
    case 'comfyui': return <ComfyUI folder={folder} enabled={enabledEditor(mcp, kind)} close={close} />;
    case 'roblox': return <Roblox folder={folder} enabled={enabledEditor(mcp, kind)} close={close} />;
    default: return <OAuthCard service={kind} folder={folder} mcpEnabled={!mcp.includes(`!${kind}`) && (kind !== 'higgsfield' || mcp.includes(kind))} close={close} />;
  }
}
