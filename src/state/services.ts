import { t } from '../i18n.ts';
import type { Login, McpServer } from './types.ts';

/** Znane usługi: kategoria na liście i kolor znaku (czarne marki dostają kolor tekstu). */
export const SERVICES = {
  gcloud: { category: ['Google Cloud CLI', 'Google Cloud CLI', 'Google Cloud CLI'], color: '#4285f4' },
  amplify: { category: ['Hosting', 'Hosting', 'Hosting'], color: '#dd344c' },
  meshy: { category: ['AI 3D models', 'Modele 3D z AI', 'Modelos 3D con IA'], color: '#9685ee' },
  polyhaven: { category: ['CC0 assets', 'Zasoby CC0', 'Recursos CC0'], color: '#42b79c' },
  context7: { category: ['Current library docs', 'Aktualne dokumentacje', 'Documentación actual de librerías'], color: '#059669' },
  supabase: { category: ['Database', 'Baza danych', 'Base de datos'], color: '#3ecf8e' },
  railway: { category: ['Hosting', 'Hosting', 'Hosting'], color: 'var(--text)' },
  vercel: { category: ['Hosting', 'Hosting', 'Hosting'], color: 'var(--text)' },
  netlify: { category: ['Hosting', 'Hosting', 'Hosting'], color: '#00c7b7' },
  cloudflare: { category: ['Whole account', 'Całe konto', 'Toda la cuenta'], color: '#f38020' },
  github: { category: ['Code', 'Kod', 'Código'], color: 'var(--text)' },
  meta: { category: ['Facebook Pages and Instagram', 'Strony Facebooka i Instagram', 'Páginas de Facebook e Instagram'], color: '#0866ff' },
  instagram: { category: ['Professional account', 'Konto profesjonalne', 'Cuenta profesional'], color: '#d52c77' },
  gitlab: { category: ['Code', 'Kod', 'Código'], color: '#fc6d26' },
  figma: { category: ['Design', 'Projektowanie', 'Diseño'], color: '#f24e1e' },
  sentry: { category: ['Errors', 'Błędy', 'Errores'], color: '#a78bfa' },
  resend: { category: ['E-mail', 'E-maile', 'Correo'], color: 'var(--text)' },
  shopify: { category: ['Shopify docs', 'Dokumentacja Shopify', 'Documentación de Shopify'], color: '#7ab55c' },
  stripe: { category: ['Payments', 'Płatności', 'Pagos'], color: '#7a73ff' },
  shadcn: { category: ['UI components', 'Komponenty UI', 'Componentes UI'], color: 'var(--text)' },
  magic: { category: ['UI components', 'Komponenty UI', 'Componentes UI'], color: '#0040ff' },
  neon: { category: ['Database', 'Baza danych', 'Base de datos'], color: '#00e599' },
  forgegui: { category: ['Game graphics', 'Grafika do gier', 'Gráficos para juegos'], color: 'var(--text)' },
  higgsfield: { category: ['Images and video', 'Zdjęcia i wideo', 'Imágenes y vídeo'], color: 'var(--text)' },
  comfyui: { category: ['Images and video', 'Zdjęcia i wideo', 'Imágenes y vídeo'], color: 'var(--text)' },
  firebase: { category: ['Database', 'Baza danych', 'Base de datos'], color: '#ff9100' },
  blender: { category: ['Modeling', 'Modelowanie', 'Modelado'], color: '#e87d0d' },
  roblox: { category: ['Games', 'Gry', 'Juegos'], color: '#00a2ff' },
};
export type Service = keyof typeof SERVICES;

/** Usługa, której dotyczy krok: wywołanie MCP, szukanie lub czytanie jej plików, jej skill. */
export const stepService = (step: string): Service | undefined => serviceOf({ name: step, target: '' });

/** 21st.dev ma u nas serwer `magic`, a tej nazwy użytkownik nigdzie indziej nie widzi. */
export const stepLabel = (step: string) => step.replace(/^koordo_(?=[\w-]+: )/, '').replace(/^(magic|21st)(?=: )/, '21st.dev');

/** Rozpoznaje usługę po nazwie serwera, adresie lub poleceniu. 21st.dev ma u nas dawną nazwę `magic`, a agenci zapisują je w projekcie jako „21st”. */
export const serviceOf = ({ name, target }: McpServer): Service | undefined => {
  const text = `${name} ${target}`.toLowerCase().replace(/(^|__)21st|21st\.dev/g, '$1magic');
  return (Object.keys(SERVICES) as Service[]).find((key) => key === 'meta' ? /^(?:koordo_)?meta(?:[: ]|$)/i.test(name) : text.includes(key));
};

/** Dostępny w każdym projekcie, ale jeszcze niewłączony: czeka w oknie MCP w „Do podłączenia”, a nie w panelu projektu. */
export const isWaiting = (m: McpServer, on: string[]) => !m.auto && !m.found && ['shadcn', 'blender', 'comfyui', 'roblox', 'polyhaven'].includes(m.name) && !on.includes(m.name);

/** Wbudowana przeglądarka (mcp.rs): Claude in Chrome dla Claude, Playwright dla pozostałych. */
export const isBrowser = ({ name, target }: McpServer) => name === 'browser' && target.includes('@playwright/mcp');

export const TITLES_OF_SERVICES: Record<Service, string> = {
  gcloud: 'Google Cloud',
  amplify: 'AWS Amplify',
  meta: 'Meta', instagram: 'Instagram', context7: 'Context7', meshy: 'Meshy AI', polyhaven: 'Poly Haven',
  supabase: 'Supabase', railway: 'Railway', vercel: 'Vercel', netlify: 'Netlify', cloudflare: 'Cloudflare', github: 'GitHub', gitlab: 'GitLab', figma: 'Figma', sentry: 'Sentry', resend: 'Resend', shopify: 'Shopify', stripe: 'Stripe', shadcn: 'shadcn/ui', magic: '21st.dev', neon: 'Neon', forgegui: 'ForgeGUI', higgsfield: 'Higgsfield', comfyui: 'ComfyUI', firebase: 'Firebase', blender: 'Blender', roblox: 'Roblox Studio',
};

/** Serwer nazwany jak usługa dostaje jej pisownię; własne nazwy zostają. */
export function serverTitle(server: McpServer): string {
  if (isBrowser(server)) return t('Browser', 'Przeglądarka', 'Navegador');
  const service = serviceOf(server);
  return service && (server.name.toLowerCase() === service || /^21st/i.test(server.name)) ? TITLES_OF_SERVICES[service] : server.name;
}

export function categoryOf(server: McpServer): string {
  if (server.cloud_project) return server.cloud_project;
  if (isBrowser(server)) return t('sees the site', 'ogląda stronę', 've el sitio');
  const service = serviceOf(server);
  if (!service) return t('MCP server', 'serwer MCP', 'servidor MCP');
  const [en, pl, es] = SERVICES[service].category;
  return t(en, pl, es).toLowerCase();
}

export const titles_ = (services: Login[]) => services.map((x) => TITLES_OF_SERVICES[x]).join(', ');
