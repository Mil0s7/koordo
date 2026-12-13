import cloudflare from './logos/cloudflare.svg';
import figma from './logos/figma.svg';
import github from './logos/github.svg';
import railway from './logos/railway.svg';
import resend from './logos/resend.svg';
import sentry from './logos/sentry.svg';
import supabase from './logos/supabase.svg';
import vercel from './logos/vercel.svg';
import { SERVICES, type Service } from './state.ts';

const ICONS: Record<Service, string> = { cloudflare, figma, github, railway, resend, sentry, supabase, vercel };

/** Znak usługi w jej kolorze. */
export const Mark = ({ service }: { service: Service }) => (
  <i className="mark" title={service} style={{ background: SERVICES[service].color, maskImage: `url("${ICONS[service]}")` }} />
);
