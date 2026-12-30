# Brama dostępu do zasobów Roblox przed startem zadania

Data: 2026-12-30
Status: superseded on 2026-12-30. The start gate (sections 2, 3, 5 and the "Start anyway" button) was removed because it held every programmer task, also those without an import. The card now appears under the message that reports the denied file.

## Problem

Import lokalnych modeli (.glb/.gltf/.fbx) do Roblox Studio idzie domyślnie przez
Open Cloud (`open_cloud_invoke` → `insert_asset`). Roblox wymaga, by plik leżał w
folderze zatwierdzonym w MCP Permissions. Zgoda jest zapisywana na koncie Roblox
per gra i **tylko użytkownik może ją nadać** — klient MCP nie ma na to narzędzia.

Dziś ściana zgody pojawia się w środku zadania: agent pali tokeny, sondy
`get_permissions` przy wielu sesjach Studio czekają do 30 s, a agent (np.
Antigravity) dodatkowo publikuje pytanie z opcjami zamiast czekać cicho.

Dodatkowo karta `RobloxAssets` pokazuje fałszywy alarm „Nie udało się odczytać
uprawnień tej gry" dla **lokalnych, nieopublikowanych plików** (.rbxlx), bo
uprawnienia Open Cloud nie dotyczą lokalnych miejsc (`get_permissions` nie ma
czego czytać → `allowed: null`).

## Cel

Globalnie, dla każdego: import zasobów przechodzi sprawnie, a 100% tego, co da
się zautomatyzować, dzieje się samo. Jednorazowy klik zgody na grę jest
nieusuwalny (granica Roblox), ale ma pojawić się **przed** pracą, nie w środku.

## Zakres

Tylko import zasobów Roblox. Bez zmian w moście MCP (protokół), bez wzorca dla
innych integracji, bez lokalnego pipeline'u jako globalnego domyślnego.

## Design

### 1. Rozróżnienie gra lokalna vs opublikowana (`mcp.rs`)

`list_roblox_studios` zwraca `placeId` tylko dla opublikowanych gier; lokalne
pliki są „listed by name only". W `probe_studio` (pętla `assets`):

- Gra bez `placeId` (i `place_id`) → `local: true`, `allowed: null`, **bez**
  wywołania `get_permissions`.
- Gra z `placeId` → jak dziś: `get_permissions` → `allowed`.

`Access.games[]` zyskuje pole `local?: boolean`.

Uwaga: dokładna nazwa pola placeId w odpowiedzi Studio do potwierdzenia na żywo
(brak Studio na maszynie deweloperskiej). Obsługujemy `placeId` i `place_id`.

### 2. Brama `assetsStart.ts` (wzorzec `branchStart.ts`)

Brama per folder, trzyma wysyłkę zadania programisty z włączonym Robloxem.

- `prepareAssets(folder, run, needsGate, decided)` — tworzy bramę synchronicznie
  (równoległe zadania z folderu dzielą ją), potem async woła `needsGate()`.
  Gdy `false` → natychmiast `granted` (bez bramy). Gdy `true` → czeka.
- `needsGate()` w `useWork`: `invoke('roblox_assets', {folder, create:true})` i
  `games.some(g => !g.local && g.allowed === false)`. Błąd sondy / Studio
  offline / `allowed: null` → **nie blokuje** (reaktywna karta zostaje).
- `releaseAssets(folder)` → `granted` (gdy dostęp potwierdzony).
- `skipAssets(folder)` → `skip` („Start mimo to").
- `cancelAssets(run)` → `cancel` (stop zadania; wołane w `App.tsx` obok
  `cancelBranch`).
- `assetsWaiting(folder)`, `waitingForAssets(run)`, `subscribeAssets(fn)`.
- `decided(choice)` wołane tylko gdy brama realnie istniała i została zwolniona
  przez użytkownika/dostęp (nie przy `cancel` ani gdy brama nie była potrzebna).

### 3. Integracja w `useWork.ts`

W `branch()`, po `prepareBranch`, dla `job && !job.review` i
`enabledEditor(p.config.mcp, 'roblox')`:

- `await prepareAssets(...)`.
- `decided('granted')` → notka MUTED „✓ Roblox · Studio ma dostęp do assets".
- `decided('skip')` → dopisz do `args.prompt`, że upload niedostępny: użyj
  ręcznego importu albo pomiń; nie ponawiaj zgody.

### 4. Karta `RobloxAssets.tsx`

- `shown` tylko dla gier `!local && allowed !== true` → lokalne nie straszą.
- Gra `local` → spokojna notka „Gra lokalna — upload nie jest używany".
- Gra opublikowana `allowed: null` → zostaje „Nie udało się odczytać uprawnień"
  + „Ponów".
- Przy `assetsWaiting(folder)` dodatkowy przycisk „Start mimo to" →
  `skipAssets(folder)`.
- Przy potwierdzonym dostępie (miejsce dispatcha `roblox-assets-ready`) woła też
  `releaseAssets(folder)`. Istniejące `assetsReady` wznawia zablokowany import.

### 5. Status zespołu (`Team.tsx`)

`useSyncExternalStore(subscribeAssets, () => assetsWaiting(folder))`; gdy
`waitingForAssets(run)` → „Czeka na dostęp Studio" (przed statusem gałęzi).

### 6. Instrukcja agenta (`engine.rs`, 3 poprawki, EN/PL/ES)

1. „Jeśli projekt ma udokumentowany lokalny pipeline zasobów (build script +
   eksporty w assets/), idź nim zamiast uploadować."
2. „Celuj w sesję Studio zgodną z plikiem/placeId projektu; nie przerywaj pracy
   sprawdzaniem wszystkich połączeń."
3. „Przy odmowie czekaj cicho — nie publikuj pytania ani opcji; kartą zajmuje
   się Koordo."

## Error handling

- Studio offline / błąd sondy / `allowed: null` → brama nie blokuje; reaktywna
  karta i `ROBLOX_LOCAL_FILE_DENIED` zostają jako zabezpieczenie.
- Stop zadania → `cancelAssets` zwalnia bramę.
- Równoległe zadania z folderu → jedna brama, jedna decyzja.

## Testy

- `assetsStart.test.ts` (node): równoległe zadania dzielą bramę; `skip`
  zwalnia; `cancel` przy stopie; brak potrzeby → natychmiast `granted`;
  `release` po dostępie; `decided` tylko dla realnej bramy.
- `mcp.rs`: rozszerzenie `studio_assets_checks_existing_projects_and_each_open_game`
  o grę lokalną (bez placeId → `local:true`, brak `get_permissions`) i placeId
  dla gier opublikowanych.
- `frontend:check` (states/behaviour/screens) + build + testy node + cargo.

## Weryfikacja na żywo

Brak Roblox Studio na maszynie deweloperskiej → żywy przebieg (zgoda w Studio,
wznowienie importu, pole placeId) **niesprawdzony**. Do testu użytkownika /
znajomego. Zgodnie z AGENTS.md oznaczone jako nieukończone w części żywej.

## Czego świadomie nie robimy

- Lokalny pipeline geometrii jako globalny domyślny (gorsze meshe, maszyneria
  per projekt).
- Zmiany w moście MCP / protokole.
- Wzorzec preflight dla wszystkich integracji.