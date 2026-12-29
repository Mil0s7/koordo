import blender from './logos/blender.svg';
import cloudflare from './logos/cloudflare.svg';
import context7 from './logos/context7.svg';
import figma from './logos/figma.svg';
import figmaColor from './logos/figma-color.svg';
import firebase from './logos/firebase.svg';
import github from './logos/github.svg';
import forgegui from './logos/forgegui.svg';
import higgsfield from './logos/higgsfield.png';
import gcloud from './logos/gcloud.svg';
import gitlab from './logos/gitlab.svg';
import netlify from './logos/netlify.svg';
import railway from './logos/railway.svg';
import resend from './logos/resend.svg';
import neon from './logos/neon.svg';
import neonColor from './logos/neon-color.svg';
import roblox from './logos/roblox.svg';
import sentry from './logos/sentry.svg';
import shadcn from './logos/shadcn.svg';
import shopify from './logos/tech/shopify.svg';
import stripe from './logos/tech/stripe.svg';
import magic from './logos/21st.svg';
import supabase from './logos/supabase.svg';
import vercel from './logos/vercel.svg';
import { SERVICES, type Service } from './state.ts';

const ICONS: Record<Service, string> = { blender, cloudflare, context7, figma, gcloud, github, gitlab, netlify, railway, resend, roblox, sentry, shadcn, shopify, stripe, supabase, vercel, magic, neon, forgegui, higgsfield, firebase };

// oryginalne kolorowe logo, w płomieniu Firebase maska zostawiłaby jeden kształt; na kolorowym kaflu (white) zostaje biały kształt
const COLOR: Partial<Record<Service, string>> = { figma: figmaColor, neon: neonColor, firebase };

/** Znak usługi w jej kolorze. */
export const Mark = ({ service, white }: { service: Service; white?: boolean }) => service === 'context7' ? (
  <img className="mark" src={context7} alt="" title="Context7" />
) : COLOR[service] && !white ? (
  <img className="mark" src={COLOR[service]} alt="" title={service} />
) : (
  <i className="mark" title={service} style={{ background: white ? '#fff' : SERVICES[service].color, maskImage: `url("${ICONS[service]}")` }} />
);
