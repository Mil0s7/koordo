# Startery projektów w Koordo

Data: 2026-12-31
Status: approved in chat 2026-12-31 (kierunek: startery w Koordo, pełne pokrycie katalogu integracji).

## Problem

Nowy projekt startuje z pustego folderu: użytkownik pamięta sobie stack i
integracje, a agent dostaje się do pracy bez kontekstu. Koordo ma 25 usług
(`SERVICES`) plus wbudowaną przeglądarkę, a typowy projekt wykorzystuje z tego kilka.

## Cel

„Nowy projekt ze startera": jeden klik → działający szkielet, integracje
zaoferowane jako istniejące karty, agent z rolami z `AGENTS.md` stempla.
Każda usługa z katalogu jest wykorzystana w przynajmniej jednym starterze;
starter Showcase spina wszystko razem i jest end-to-end testem integracji.

## Zakres

Galeria w aplikacji + manifest + klonowanie z template'ów GitHub + checklista
integracji. Bez zmian w moście MCP, bez nowych kart (korzystamy z istniejących),
przepływ pustego projektu bez zmian.

## Design

### 1. Manifest `src/state/starters.ts`

- `STARTERS: Starter[]` — `id`, `name` [en, pl, es], `blurb` [en, pl, es],
  `chips` (stack), `repo` (template GitHub), `integrations` (`Service[]`).
- Szablony to repozytoria `Mil0s7/koordo-starter-<id>`; klonowanie idzie
  istniejącym silnikiem git.
- Test pokrycia: suma `integrations` wszystkich starterów == klucze
  `SERVICES`; unikalne `id`; poprawne formaty `repo`.

### 2. Presety v1

| id | stack |
| --- | --- |
| `saas` | Vite+React+TS, Supabase, Neon, Vercel, Netlify, Cloudflare, GitHub, GitLab, Sentry, Stripe, Resend, shadcn/ui, 21st.dev, Context7 |
| `astro-firebase-aws` | Astro, Firebase, AWS Amplify, Google Cloud, Sentry, GitHub, Context7 |
| `landing` | Astro, Figma, Higgsfield, ForgeGUI, Netlify, Cloudflare, Context7 |
| `shopify` | Shopify, Stripe, Resend, Sentry, GitHub, Context7 |
| `shop` | Vite+React, Supabase, Neon, Stripe, Railway, Resend, Sentry, shadcn/ui, 21st.dev, Context7 |
| `roblox` | Roblox Studio, Blender, Meshy AI, Poly Haven, Higgsfield, ForgeGUI, GitHub (CI), Context7 |
| `showcase` | wszystko powyżej |

Wszystkie presety dostają też wbudowaną przeglądarkę (Playwright /
Claude in Chrome).

### 3. Showcase jako test integracji

Showcase spina wszystkie integracje na jednym backendzie. Job CI w stemplu
sonduje każdą integrację (karty / sondy MCP): coś nie działa, build wydania
wywala błąd, zanim ktoś o tym zapomni. Showcase jest zarazem wizytówką
„na co stać Koordo".

### 4. Kreator w UI

Menu „Nowy projekt" → „Ze startera" → galeria kart (nazwa, blurb, chipy
stacku, ikony integracji) → nazwa i folder → klonowanie z postępem →
otwarcie projektu → checklista „Podłącz integracje" otwiera istniejące karty
dla niezałożonych usług → agent startuje z rolami z `AGENTS.md` stempla.
Checklista przypomina, ale nie blokuje pracy.

### 5. Zawartość każdego stempla

Działający szkielet (`npm run dev`), `AGENTS.md` z rolami i regułami stacku,
szkielet `KNOWLEDGE.md`, `.github/workflows` (test+lint), `.gitignore`,
konfiguracje stacku (astro.config, firebase.json itd.). Resztę dokłada zespół
agentów.

### 6. Przyrostowy wzrost

Nowa usługa → trafia do któregoś startera i test pokrycia przechodzi.
Nowy starter = wpis w manifeście + repo template; UI się nie zmienia.

## Error handling

- Brak gita / nieosiągalny template → czytelny błąd na karcie + ponowienie;
  powrót do galerii bez utraty stanu.
- Folder niepusty → istniejące zachowanie projektów.
- Niepodłączona integracja → checklista przypomina; praca nie jest blokowana.

## Testy

- `starters.test.ts` (node): pokrycie katalogu, unikalne id, formaty repo;
  przepływ kreatora wzorcem `state.test.ts` (klon → checklista → karty).
- `frontend:check` + build + testy node + cargo.

## Czego świadomie nie robimy

- Edytor starterów i własne startery z aplikacji w v1 (stały zestaw).
- Automatyczne łączenie integracji bez kliku użytkownika (karty wymagają
  zgody).
- Zmiany w protokole MCP.