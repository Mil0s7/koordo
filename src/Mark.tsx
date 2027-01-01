import type { CSSProperties } from 'react';
import meta from './logos/meta.svg';
import instagram from './logos/instagram.svg';
import amplify from './logos/amplify.svg';
import blender from './logos/blender.svg';
import comfyui from './logos/comfyui.svg';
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
import meshy from './logos/meshy.svg';
import polyhaven from './logos/polyhaven.svg';
import roblox from './logos/roblox.svg';
import sentry from './logos/sentry.svg';
import shadcn from './logos/shadcn.svg';
import shopify from './logos/tech/shopify.svg';
import stripe from './logos/tech/stripe.svg';
import magic from './logos/21st.svg';
import supabase from './logos/supabase.svg';
import vercel from './logos/vercel.svg';
import blenderColor from './logos/blender-color.svg';
import cloudflareColor from './logos/cloudflare-color.svg';
import gcloudColor from './logos/gcloud-color.svg';
import gitlabColor from './logos/gitlab-color.svg';
import meshyColor from './logos/meshy-color.svg';
import polyhavenColor from './logos/polyhaven-color.svg';
import shopifyColor from './logos/shopify-color.svg';
import supabaseColor from './logos/supabase-color.svg';
import { SERVICES, type Service } from './state.ts';

const ICONS: Record<Service, string> = { meta, instagram, amplify, meshy, polyhaven, blender, cloudflare, context7, figma, gcloud, github, gitlab, netlify, railway, resend, roblox, sentry, shadcn, shopify, stripe, supabase, vercel, magic, neon, forgegui, higgsfield, comfyui, firebase };

// oryginalne kolorowe logo, w płomieniu Firebase maska zostawiłaby jeden kształt; na kolorowym kaflu (white) zostaje biały kształt
const COLOR: Partial<Record<Service, string>> = { figma: figmaColor, neon: neonColor, firebase };

// kafle w oknie MCP: oryginalne logo tych marek, których znak ma własne kolory
const TILE: Partial<Record<Service, string>> = { ...COLOR, meta, context7, blender: blenderColor, cloudflare: cloudflareColor, gcloud: gcloudColor, gitlab: gitlabColor, meshy: meshyColor, polyhaven: polyhavenColor, shopify: shopifyColor, supabase: supabaseColor };

/** Logo w ikonie kafla: kolorowe, a bez takiej wersji białe (Higgsfield i ComfyUI czarne, bo ich limonka jest jasna). */
export const TileMark = ({ service }: { service: Service }) => TILE[service] ? <img className="mark" src={TILE[service]} alt="" /> : <Mark service={service} white={service === 'higgsfield' || service === 'comfyui' ? '#0a0a0a' : '#fff'} />;

/** Znak usługi w jej kolorze. */
export const Mark = ({ service, white }: { service: Service; white?: boolean | string }) => service === 'context7' ? (
  <img className="mark" src={context7} alt="" title="Context7" />
) : COLOR[service] && !white ? (
  <img className="mark" src={COLOR[service]} alt="" title={service} />
) : (
  <i className={service === 'instagram' ? 'mark instagram-mark' : 'mark'} title={service} style={{ background: white ? (white === true ? '#fff' : white) : SERVICES[service].color, maskImage: `url("${ICONS[service]}")` }} />
);

/** Kolory kafli jak na koordo.dev/integrations: pełny kolor marki, a na nim ikona z logo. */
export const BRAND: Record<string, string> = { context7: '#059669', supabase: '#1f9b6a', railway: '#853bce', vercel: '#0a0a0a', netlify: '#00a99d', cloudflare: '#f38020', magic: '#0040ff', neon: '#00b874', meshy: '#c91c65', polyhaven: '#1a87a3', forgegui: '#24272c', higgsfield: '#0a0a0a', comfyui: '#211927', github: '#1f883d', gitlab: '#e24329', figma: '#f24e1e', sentry: '#362d59', resend: '#0a0a0a', shadcn: '#0a0a0a', shopify: '#5e8e3e', stripe: '#635bff', blender: '#e87d0d', roblox: '#00a2ff', firebase: '#dd2c00', amplify: '#dd344c' };
export const ART: Partial<Record<Service, string>> = { instagram: 'linear-gradient(135deg, #442071, #97195f 62%, #b72b51)', firebase: 'linear-gradient(135deg, #ffc400 0%, #ff9100 30%, #dd2c00 100%)' };
/** Tło ikony, gdy nie jest białe (kolorowe logo) ani w kolorze kafla (białe logo). */
export const ICON: Partial<Record<Service, string>> = { roblox: '#000', instagram: 'radial-gradient(circle at 27% 108%, #ffdf71 0 10%, #ff7630 29%, #ff164b 49%, transparent 69%), linear-gradient(145deg, #405de6, #a600ed 39%, #fa0083 80%)', context7: '#059669', github: '#0a0a0a', higgsfield: '#d1fe17', comfyui: '#f2ff59', railway: '#13111c', netlify: 'linear-gradient(105deg, #b9a5f5 0%, #1a55ff 34%, #0040f0 72%, #12cfd0 100%)' };

/** Ikona usługi jak w oknie MCP: logo na kaflu w kolorze marki. */
export const ServiceIcon = ({ service }: { service: Service }) => (
  <span className="icon" style={{ '--brand': BRAND[service], '--art': ART[service], background: ICON[service] } as CSSProperties}><TileMark service={service} /></span>
);
