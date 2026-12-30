# Startery projektów — plan implementacji

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** „Nowy projekt ze startera": galeria 7 presetów w oknie nowego projektu, klonowanie template'ów z GitHuba i checklista integracji (StartWindow) z wyselekcjonowanymi usługami stempla.

**Architecture:** Manifest `src/state/starters.ts` (czyste dane + test pokrycia katalogu). Backend: jedna komenda `starter_clone` w `commands/projects.rs` nad istniejącym `update::git`. UI: galeria w `AddProject.tsx` (+ nowy `Starters.tsx`), checklista to istniejący `StartWindow` z `preset` i wylistowanymi kartami (`cardOf` w `Team.tsx`).

**Tech Stack:** Tauri v2 + React 19 + TS; testy `node --test "src/*.test.ts"` i `cargo test --manifest-path src-tauri/Cargo.toml`; build `npm run build`.

## Global Constraints

- Wszystkie teksty widoczne w UI przez `t(en, pl, es)` z `src/i18n.ts`; komentarze w kodzie po polsku, jak reszta repo.
- Bez nowych zależności; bez zmian w protokole MCP; bez nowych kart (`CARDS` z `src/ServiceCard.tsx` bez zmian).
- Adres template'u budowany z `koordo-starter-<id>` — użytkownik nie podaje URL-a.
- Komendy weryfikacji: `node --test "src/*.test.ts"`, `cargo test --manifest-path src-tauri/Cargo.toml`, `npm run build`.

## File Structure

- Create: `src/state/starters.ts` — manifest `STARTERS` + `repoOf` (czyste dane, bez importów tsx).
- Create: `src/starters.test.ts` — pokrycie katalogu, unikalne id, formaty repo.
- Modify: `src-tauri/src/commands/projects.rs` — `starter_clone` + `template_url` + `clone_template`, helpery błędów nazwy/miejsca/istnienia (współdzielone z `project_create`).
- Modify: `src-tauri/src/main.rs:131` — rejestracja `commands::projects::starter_clone`.
- Create: `src/Starters.tsx` — galeria kart starterów (klasa `.option`, zero nowego CSS).
- Modify: `src/AddProject.tsx` — trzecia opcja „Ze startera", widok galerii, banner stempla, `create` przez `starter_clone`, czwarty parametr `add(..., starter?)`.
- Modify: `src/Team.tsx` — `export const cardOf` + `preset?: Card[]` w `StartWindow`.
- Modify: `src/App.tsx` — stan `starterOf`, przekazanie presetu do `StartWindow`, czwarty parametr w `add`.

---

### Task 1: Manifest starterów i test pokrycia

**Files:**
- Create: `src/state/starters.ts`
- Test: `src/starters.test.ts`

**Interfaces:**
- Produces: `type Starter = { id: string; name: [string, string, string]; blurb: [string, string, string]; chips: string[]; integrations: Service[] }`, `STARTERS: Starter[]`, `repoOf(id: string): string`.
- Consumes: `Service` z `src/state/services.ts`.

- [ ] **Step 1: Napisz test, który ma failować**

`src/starters.test.ts`:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SERVICES, type Service } from './state/services.ts';
import { STARTERS, repoOf } from './state/starters.ts';

test('każdy starter ma trzy języki nazwy i opisu, unikalne id i chipy', () => {
  const ids = new Set<string>();
  for (const starter of STARTERS) {
    assert.ok(!ids.has(starter.id), starter.id);
    ids.add(starter.id);
    assert.equal(starter.name.length, 3);
    assert.equal(starter.blurb.length, 3);
    assert.ok(starter.chips.length > 0 && starter.chips.every((chip) => chip.trim()));
  }
});

test('sześć starterów pokrywa cały katalog usług', () => {
  const used = new Set<Service>();
  for (const starter of STARTERS.filter((s) => s.id !== 'showcase')) for (const k of starter.integrations) used.add(k);
  for (const k of Object.keys(SERVICES) as Service[]) assert.ok(used.has(k), k);
});

test('showcase ma wszystko, a adresy template\'ów są poprawne', () => {
  const showcase = STARTERS.find((s) => s.id === 'showcase');
  assert.ok(showcase);
  for (const k of Object.keys(SERVICES) as Service[]) assert.ok(showcase!.integrations.includes(k), k);
  for (const s of STARTERS) assert.equal(repoOf(s.id), `koordo-starter-${s.id}`);
});
```

- [ ] **Step 2: Uruchom test i sprawdź, że failuje**

Run: `node --test src/starters.test.ts`
Expected: FAIL — `Cannot find module '.../state/starters.ts'`.

- [ ] **Step 3: Manifest**

`src/state/starters.ts`:

```ts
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
```

- [ ] **Step 4: Uruchom testy i sprawdź, że przechodzą**

Run: `node --test src/starters.test.ts`
Expected: 3 PASS.

- [ ] **Step 5: Commit**

```bash
git add src/state/starters.ts src/starters.test.ts
git commit -m "feat: project starter manifest with full integration coverage"
```

---

### Task 2: Komenda `starter_clone`

**Files:**
- Modify: `src-tauri/src/commands/projects.rs`
- Modify: `src-tauri/src/main.rs:131`

**Interfaces:**
- Consumes: `crate::update::git(root, args)` z `src-tauri/src/update.rs:18`.
- Produces: komenda Tauri `starter_clone(parent: PathBuf, name: String, template: String) -> Result<PathBuf, String>`; wewnętrzne `template_url(&str)`, `clone_template(&Path, &str, &str)`, helpery `err_name()`, `err_location()`, `err_exists()`.

- [ ] **Step 1: Napisz test Rust, który ma failować**

Na końcu modułu testów w `src-tauri/src/commands/projects.rs` (obok `new_projects_get_clean_names`):

```rust
    #[test]
    fn clones_a_template_into_a_new_folder_only() {
        let parent = std::env::temp_dir().join(format!("koordo-starter-{}", std::process::id()));
        std::fs::create_dir_all(&parent).unwrap();
        let seed = parent.join("seed");
        std::fs::create_dir(&seed).unwrap();
        crate::update::git(&seed, &["init", "-q"]).unwrap();
        std::fs::write(seed.join("AGENTS.md"), "# team\n").unwrap();
        crate::update::git(&seed, &["add", "."]).unwrap();
        crate::update::git(&seed, &["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"]).unwrap();
        super::clone_template(&parent, "nowy", seed.to_str().unwrap()).unwrap();
        assert!(parent.join("nowy").join("AGENTS.md").is_file());
        assert!(super::clone_template(&parent, "nowy", seed.to_str().unwrap()).is_err());
        assert!(super::template_url("koordo-starter-saas").unwrap().starts_with("https://github.com/Mil0s7/koordo-starter-saas.git"));
        assert!(super::template_url("https://zly.pl/x").is_err());
        assert!(super::template_url("koordo-starter-../zly").is_err());
        std::fs::remove_dir_all(&parent).unwrap();
    }
```

- [ ] **Step 2: Uruchom test i sprawdź, że failuje**

Run: `cargo test --manifest-path src-tauri/Cargo.toml clones_a_template`
Expected: FAIL — brak `clone_template` / `template_url`.

- [ ] **Step 3: Implementacja**

W `src-tauri/src/commands/projects.rs` zmień `use std::path::PathBuf;` na `use std::path::{Path, PathBuf};` i dodaj po `project_create`:

```rust
fn err_name() -> String {
    engine::tr("The name may contain letters, digits, spaces, dots, hyphens and underscores. It must start with a letter or digit.", "Nazwa może mieć litery, cyfry, spacje, kropki, myślniki i podkreślenia. Musi zaczynać się literą lub cyfrą.", "El nombre puede tener letras, números, espacios, puntos, guiones y guiones bajos. Debe empezar por una letra o un número.").into()
}

fn err_location() -> String {
    engine::tr("That location does not exist.", "To miejsce nie istnieje.", "Esa ubicación no existe.").into()
}

fn err_exists() -> String {
    engine::tr("A folder with this name already exists there. Choose another name or add it as an existing project.", "Jest tam już folder o tej nazwie. Podaj inną nazwę albo dodaj go jako istniejący projekt.", "Ya existe una carpeta con ese nombre. Elige otro nombre o añádela como proyecto existente.").into()
}
```

Podmień w `project_create` trzy zduplikowane bloki błędów na wywołania helperów (`Err(err_name())`, `Err(err_location())`, `Err(err_exists())`) — testy sprawdzają tylko `is_err()`.

Następnie:

```rust
/// Szablon z nazwy `koordo-starter-<id>`; żaden inny adres nie przechodzi, więc nie da się wcisnąć innego serwera.
fn template_url(template: &str) -> Result<String, String> {
    let rest = template.strip_prefix("koordo-starter-").filter(|id| !id.is_empty() && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')).ok_or_else(|| engine::tr("Unknown template.", "Nieznany szablon.", "Plantilla desconocida.").to_string())?;
    Ok(format!("https://github.com/Mil0s7/koordo-starter-{rest}.git"))
}

fn clone_template(parent: &Path, name: &str, url: &str) -> Result<(), String> {
    crate::update::git(parent, &["clone", "--depth", "1", url, name])
        .map_err(|e| format!("{}: {e}", engine::tr("Could not download the template", "Nie udało się pobrać szablonu", "No se pudo descargar la plantilla")))
}

/// Klonuje template projektu w wybrane miejsce; folder musi być nowy, a nazwa taka sama jak przy zwykłym projekcie.
#[tauri::command(async)]
pub(crate) fn starter_clone(parent: PathBuf, name: String, template: String) -> Result<PathBuf, String> {
    let name = name.trim();
    if !project_name(name) {
        return Err(err_name());
    }
    let url = template_url(&template)?;
    if !parent.is_absolute() || !parent.is_dir() {
        return Err(err_location());
    }
    let folder = parent.join(name);
    if folder.exists() {
        return Err(err_exists());
    }
    clone_template(&parent, name, &url)?;
    Ok(folder)
}
```

W `src-tauri/src/main.rs:131` w liście `generate_handler!` po `commands::projects::project_create,` dodaj `commands::projects::starter_clone,`.

- [ ] **Step 4: Uruchom testy i sprawdź, że przechodzą**

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: wszystkie PASS, w tym `clones_a_template_into_a_new_folder_only` i istniejące testy projektów.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/commands/projects.rs src-tauri/src/main.rs
git commit -m "feat: starter_clone command clones a Koordo template into a new project folder"
```

---

### Task 3: Galeria starterów w oknie nowego projektu

**Files:**
- Create: `src/Starters.tsx`
- Modify: `src/AddProject.tsx`

**Interfaces:**
- Consumes: `STARTERS`, `repoOf`, `Starter` z Task 1; komenda `starter_clone` z Task 2; `Mark`/`TileMark` z `src/Mark.tsx`; klasa `.option` ze `styles.css`.
- Produces: `StarterGallery({ pick, close }: { pick: (starter: Starter) => void; close: () => void })`; poszerzony `add: (folder, team?, fresh?, starter?) => void`.

- [ ] **Step 1: Galeria**

`src/Starters.tsx`:

```tsx
// Galeria starterów: karta na preset, klik wybiera i wraca do formularza z banerem stempla.
import { t } from './i18n.ts';
import { TileMark } from './Mark.tsx';
import { STARTERS, type Starter } from './state/starters.ts';

const tri = (x: [string, string, string]) => t(x[0], x[1], x[2]);

export function StarterGallery({ pick, close }: { pick: (starter: Starter) => void; close: () => void }) {
  return (
    <div className="scroll">
      {STARTERS.map((starter) => (
        <button type="button" className="option" key={starter.id} onClick={() => pick(starter)}>
          <TileMark service={starter.integrations[0]} />
          <span>
            <b>{tri(starter.name)}</b>
            <small>{tri(starter.blurb)} · {starter.chips.join(' · ')}</small>
          </span>
        </button>
      ))}
      <div className="buttons">
        <button type="button" onClick={close}>{t('Cancel', 'Anuluj', 'Cancelar')}</button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Podpięcie w `AddProject.tsx` (chirurgiczne poprawki)**

Importy (po istniejących):

```ts
import { repoOf, type Starter } from './state/starters.ts';
import { StarterGallery } from './Starters.tsx';
```

W propsach zmień podpis `add`:

```ts
add: (folder: string, team?: s.Config, fresh?: boolean, starter?: string) => void;
```

W `AddProject` dodaj stan (obok `const [fresh, setFresh] = useState(fresh);`):

```ts
const [gallery, setGallery] = useState(false);
const [starter, setStarter] = useState<Starter>();
```

Trzecia opcja w widoku opcji (przed przyciskiem „New project"):

```tsx
<button type="button" className="option" onClick={() => setGallery(true)}>
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5 9-5zm-9 9l9 5 9-5" /></svg>
  <span>
    <b>{t('From a starter', 'Ze startera', 'Desde una plantilla')}</b>
    <small>{t('Pick a ready-made stack with integrations', 'Wybierz gotowy stack z integracjami', 'Elige una plantilla con integraciones')}</small>
  </span>
</button>
```

Warunek galerii: `{fresh ? (` zmień na:

```tsx
{gallery && !starter ? (
  <StarterGallery pick={(picked) => setStarter(picked)} close={() => setGallery(false)} />
) : fresh ? (
```

Baner stempla w widoku fresh — po `<header>` z „New project" dopisz:

```tsx
{starter && <span><b>{t(starter.name[0], starter.name[1], starter.name[2])}</b> · {starter.chips.join(' · ')}</span>}
```

Przycisk „Wstecz" w widoku fresh (`onClick={() => setFresh(false)}`) zmień na:

```tsx
onClick={() => (starter ? (setGallery(true), setStarter(undefined)) : setFresh(false))}
```

`create`:

```ts
const create = (e: React.FormEvent) => {
  e.preventDefault();
  if (!name.trim() || !parent) return;
  const made = starter
    ? invoke<string>('starter_clone', { parent, name, template: repoOf(starter.id) })
    : invoke<string>('project_create', { parent, name });
  made.then((folder) => (add(folder, team, true, starter?.id), close()), (problem) => setError(String(problem)));
};
```

- [ ] **Step 3: Sprawdź kompilację**

Run: `npm run build`
Expected: tsc + vite bez błędów.

- [ ] **Step 4: Commit**

```bash
git add src/Starters.tsx src/AddProject.tsx
git commit -m "feat: starter gallery in the new project window"
```

---

### Task 4: Checklista integracji — preset w `StartWindow`

**Files:**
- Modify: `src/Team.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `STARTERS` z Task 1; `CARD`/`Card` z `src/Team.tsx`; `Card` z `src/ServiceCard.tsx:21-22`.
- Produces: `cardOf(k: s.Service): Card | undefined` z `Team.tsx`; props `preset?: Card[]` w `StartWindow`.

- [ ] **Step 1: `cardOf` i `preset` w `Team.tsx`**

Obok `const CARD` (Team.tsx:786) dodaj:

```ts
/** Karta, którą podłączymy usługę; gcloud nie ma wpisu w CARD, ale ma własną kartę. */
export const cardOf = (k: s.Service): Card | undefined => (k === 'gcloud' ? 'gcloud' : CARD[k]);
```

W `StartWindow` (Team.tsx:978) dodaj props `preset?: Card[]` i zainicjuj wybór nim — podpis z `(` na `)` zostaje dosłownie:

```ts
export function StartWindow({ project, change, close, openCard, preset }: { openCard: (kind: Card) => void; project: s.Project; change: (c: s.Config) => void; close: () => void; preset?: Card[] }) {
```

a pierwszą linijkę ciała (`const [picked, setPicked] = useState<Card[]>([]);`) zmień na:

```ts
  const [picked, setPicked] = useState<Card[]>(preset ?? []);
```

- [ ] **Step 2: Przekazanie z `App.tsx`**

Importy: do istniejącego importu z `./Team.tsx` dopisz `cardOf`; dodaj `import { STARTERS } from './state/starters.ts';`.

Stan obok `role` (App.tsx:60):

```ts
const [starterOf, setStarterOf] = useState<string>();
```

Linia 523 (wywołanie `AddProject`):

```tsx
add={(picked, chosen, fresh, starter) => void addFolder(picked, chosen).then(() => { if (fresh && !web) { setStarterOf(starter); setRole('start'); } })}
```

Linia 642 (`StartWindow`):

```tsx
{role === 'start' && <StartWindow preset={starterOf ? (STARTERS.find((x) => x.id === starterOf)?.integrations ?? []).map(cardOf).filter((k): k is Card => !!k) : []} openCard={openCard} key={folder} project={project} change={change(folder)} close={() => setRole(undefined)} />}
```

- [ ] **Step 3: Sprawdź kompilację i pełny test**

Run: `npm run build && npm test`
Expected: build bez błędów; `node --test` wszystkie PASS; `cargo test` wszystkie PASS.

- [ ] **Step 4: Commit**

```bash
git add src/Team.tsx src/App.tsx
git commit -m "feat: start window preselects the starter's integrations"
```

---

## Poza tym planem (osobny subsystem)

Stworzenie samych repozytoriów `Mil0s7/koordo-starter-<id>` z szkieletami
(sekcja 5 specu) to osobny podsystem — osobny plan po tym. Dopóki repo nie
istnieje, `starter_clone` zwraca czytelny błąd git i formularz zostaje otwarty;
aplikacja i tak działa end-to-end.

## Weryfikacja końcowa

- [ ] `npm run frontend:check` (opcjonalnie, jeśli preview działa na tej maszynie) — stany/behaviour/screens bez nowychfaili.
- [ ] Ręczny przebieg w aplikacji: „+ → Ze startera → galeria → nazwa → klon → StartWindow z zaznaczonymi kafelkami stempla → „Zacznij budować" otwiera karty. Brak template'u na GitHubie → czytelny błąd na formularzu, folder pozostaje pusty.