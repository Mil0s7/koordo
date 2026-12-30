import type { Service } from './services.ts';

/** Starter projektu: nazwa i opis w trzech językach, chipy stacku i integracje, których używa. */
export type Starter = {
  id: string;
  name: [string, string, string];
  blurb: [string, string, string];
  chips: string[];
  integrations: Service[];
};

/** Szablon żyje w osobnym repozytorium; Koordo klonuje go komendą `starter_clone`. */
export const repoOf = (id: string) => `koordo-starter-${id}`;

export const STARTERS: Starter[] = [
  {
    id: 'saas',
    name: ['Web SaaS', 'Web SaaS', 'Web SaaS'],
    blurb: ['An app that fixes its own Sentry errors and ships itself.', 'Aplikacja, która sama naprawia błędy z Sentry i sama się wdraża.', 'Una app que arregla sola sus errores de Sentry y se publica sola.'],
    chips: ['React', 'TypeScript', 'Supabase', 'Neon', 'Stripe'],
    integrations: ['supabase', 'neon', 'vercel', 'netlify', 'cloudflare', 'github', 'gitlab', 'sentry', 'stripe', 'resend', 'shadcn', 'magic', 'context7'],
  },
  {
    id: 'astro-firebase-aws',
    name: ['Astro + Firebase + AWS', 'Astro + Firebase + AWS', 'Astro + Firebase + AWS'],
    blurb: ['Content site on Astro with Firebase and AWS Amplify.', 'Strona treści na Astro, Firebase i wdrożenie na AWS Amplify.', 'Sitio de contenidos en Astro, Firebase y despliegue en AWS Amplify.'],
    chips: ['Astro', 'Firebase', 'Amplify'],
    integrations: ['firebase', 'amplify', 'gcloud', 'sentry', 'github', 'context7'],
  },
  {
    id: 'landing',
    name: ['Landing / portfolio', 'Landing / portfolio', 'Landing / portfolio'],
    blurb: ['A showcase from Figma with Higgsfield graphics on Netlify.', 'Wizytówka z Figma i grafikami z Higgsfield na Netlify.', 'Escaparate en Figma con gráficos de Higgsfield en Netlify.'],
    chips: ['Astro', 'Figma', 'Netlify'],
    integrations: ['figma', 'higgsfield', 'forgegui', 'netlify', 'cloudflare', 'context7'],
  },
  {
    id: 'shopify',
    name: ['Shopify store', 'Sklep Shopify', 'Tienda Shopify'],
    blurb: ['Shopify store with Stripe payments and Resend emails.', 'Sklep na Shopify z płatnościami Stripe i mailami Resend.', 'Tienda Shopify con pagos Stripe y correos Resend.'],
    chips: ['Shopify', 'Stripe', 'Resend'],
    integrations: ['shopify', 'stripe', 'resend', 'sentry', 'github', 'context7'],
  },
  {
    id: 'shop',
    name: ['Own store', 'Własny sklep', 'Tienda propia'],
    blurb: ['Your own store: React, Stripe and a Supabase/Neon backend.', 'Własny sklep: React, Stripe i backend na Supabase/Neon.', 'Tu tienda: React, Stripe y backend en Supabase/Neon.'],
    chips: ['React', 'Stripe', 'Railway'],
    integrations: ['supabase', 'neon', 'stripe', 'railway', 'resend', 'sentry', 'shadcn', 'magic', 'context7'],
  },
  {
    id: 'roblox',
    name: ['Roblox game', 'Gra Roblox', 'Juego Roblox'],
    blurb: ['Roblox game with Rojo, CI and 3D assets from Meshy and Poly Haven.', 'Gra Roblox z Rojo i CI, modele 3D z Meshy i Poly Haven.', 'Juego Roblox con Rojo y CI, modelos 3D de Meshy y Poly Haven.'],
    chips: ['Roblox', 'Rojo', 'Blender'],
    integrations: ['roblox', 'blender', 'meshy', 'polyhaven', 'higgsfield', 'forgegui', 'github', 'context7'],
  },
  {
    id: 'showcase',
    name: ['Showcase', 'Showcase', 'Showcase'],
    blurb: ['One project with every integration — a Koordo demo and an end-to-end test.', 'Jeden projekt ze wszystkimi integracjami — demo Koordo i test end-to-end.', 'Un proyecto con todas las integraciones — demo de Koordo y prueba end-to-end.'],
    chips: ['Wszystko', 'All', 'Todo'],
    integrations: ['gcloud', 'amplify', 'meshy', 'polyhaven', 'context7', 'supabase', 'railway', 'vercel', 'netlify', 'cloudflare', 'github', 'gitlab', 'figma', 'sentry', 'resend', 'shopify', 'stripe', 'shadcn', 'magic', 'neon', 'forgegui', 'higgsfield', 'firebase', 'blender', 'roblox'],
  },
];