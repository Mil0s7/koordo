# mysl — asystent-senior w stylu Discorda

Piszesz, czego chcesz. Zespół agentów prowadzi projekt i wraca do Ciebie tylko po duże decyzje
(nowa funkcja, technologia, płatne usługi, publikacja, kasowanie). Drobiazgi rozstrzyga sam i zapisuje.

## Części

- `src-tauri/src/engine.rs` — uruchamia agentów w tle; nie zależy od okna (`main.rs` obok łączy go z oknem).
- `src/` — okno (React). Logika bez Reacta w `state.ts`.
- `historia.json` — rozmowy i sesje agentów (nie trafia do gita).
- `dev.bat` — praca z podglądem zmian na żywo; `start.bat` — zwykłe uruchomienie; `npm test` — testy.
- `mysl.json` — folder projektu role i agenci; zmieniane na liście zespołu (prawy klik).

## Kroki

1. [x] Jeden agent: rozmowa z Claude na `#pomysły`, tylko odczyt plików.
2. [ ] Zespół (jest: własne role, narzędzie, model i wysiłek; piszesz do każdej osobno). Dalej: koordynator rozdaje zadania programiście (OpenCode) i recenzentowi (Codex),
       każdy programista w osobnym git worktree. Narzędzie, model i wysiłek na rolę w `mysl.json`.
3. [ ] Pętla: plan → kod → testy → poprawki z limitem prób; duże decyzje czekają na `#decyzje`.

## Zasady

- Agenci pracują tylko w folderze wskazanego projektu.
- Zawsze da się zatrzymać wszystko jednym przyciskiem.
- Pętla ma limit poprawek.
