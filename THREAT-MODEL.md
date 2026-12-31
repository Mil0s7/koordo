# Threat model: Koordo
<!-- threat-model-format: 1 -->

Szkic do przeglądu przez właściciela projektu. Wpisy (assumed) wymagają potwierdzenia.

## System
Koordo to aplikacja Tauri. Okno React przekazuje polecenia do procesu Rust, który uruchamia lokalne CLI agentów, skrypty i narzędzia publikacji.
Operator wybiera foldery projektów i łączy własne konta. Agenci z jednej grupy mogą pracować na wspólnych plikach.
Opcjonalny klient przeglądarkowy korzysta z HTTPS z certyfikatem sesji w zaufanej sieci lokalnej albo z prywatnego kanału Supabase Realtime.
Zakładamy jednoosobowe konto systemowe i brak publicznego przekierowania portu LAN (assumed). Wdrożenie zasad z `docs/remote.sql` wymaga potwierdzenia (assumed).
Do użytkownika trafiają aplikacja i osobna kompilacja przeglądarkowa. Testy, instrukcje wdrożeniowe i workflow wydania nie są częścią interfejsu użytkownika.

## Principals
- P1 Osoba w sieci bez sesji. Controls: ruch do serwera LAN. Trusted for: brak uprawnień do stanu i sterowania.
- P2 Autor projektu lub zależności. Controls: pliki, skrypty npm, konfigurację MCP i treść czytaną przez agenta. Trusted for: wykonanie kodu dopiero w projekcie, któremu operator ufa.
- P3 Agent i zewnętrzne narzędzia. Controls: odpowiedzi, zlecenia, wyniki i operacje w ramach udostępnionych uprawnień. Trusted for: przydzielona rola. Deklaracja sukcesu nie potwierdza testów.
- P4 Użytkownik przeglądarki. Controls: żądania i akcje zdalne. Trusted for: posiadacz linku LAN może czytać udostępniony stan i zlecać pracę agentom zgodnie z README. W trybie online uprawnienie dotyczy kanału zalogowanego konta.
- P5 Dostawcy integracji i wydań. Controls: odpowiedzi API, tożsamość konta, metadane i pliki wydania. Trusted for: dane własnej usługi. GitHub dostarcza instalator i jego sumę.
- P6 Operator komputera. Controls: foldery, konta, konfigurację agentów, udostępnianie i publikację. Trusted for: decyzje o dostępie i uruchamianiu kodu.

## Assets
- A1 Kod, niezapisana praca i historia Git we właściwym projekcie.
- A2 Tokeny, sekrety wdrożenia, sesje oraz klucz dostępu LAN.
- A3 Prywatne rozmowy, załączniki, ścieżki i wyniki narzędzi.
- A4 Prawo wykonywania poleceń, publikacji i instalacji programu na komputerze operatora.
- A5 Wiarygodność wyniku zadania i możliwość zatrzymania pracy.

## Wanted
- W1 Odczyt stanu lub sterowanie spoza uprawnionej sesji (assumed). Where: S1, S2, S3. Why: klient zdalny inicjuje działania na komputerze.
- W2 Przekazanie danych lub poświadczeń niewłaściwemu odbiorcy (assumed). Where: S3, S5, S6. Why: operator używa własnych kont.
- W3 Zapis poza projektem albo przekroczenie roli agenta (assumed). Where: S3, S4, S5. Why: procesy mają dostęp do lokalnych plików.
- W4 Uznanie przerwanej lub niesprawdzonej pracy za gotową (assumed). Where: S4, S6. Why: wynik wpływa na scalenie zmian.
- W5 Instalacja pliku niezgodnego z wybranym wydaniem (assumed). Where: S7. Why: instalator wykonuje kod lokalnie.

## Not wanted

## Validation
- V1 Wskazać stronę P, zasób A, punkt wejścia S, oczekiwaną regułę I lub G i obserwowalny skutek. Oddzielić zachowanie kodu od założeń o wdrożeniu.
- V2 Użyć danych syntetycznych i katalogów tymczasowych. Dla każdej kontroli porównać operację dozwoloną i odrzuconą. Sprawdzić stan końcowy plików, kolejki lub procesu.
- V3 Lokalne regresje obejmuje `npm test`. Przypadki referencyjne to `needs_the_key_and_passes_calls`, `stops_running_check`, `keeps_secrets_at_home` i `checks_installer_bytes`. Wyniki testów lokalnych nie potwierdzają ustawień usług.
- V4 Dla Realtime potwierdzić na dwóch kontach testowych, że każde odczytuje i wysyła wiadomości wyłącznie na własnym kanale. Odnotować wersję wdrożonych zasad i wynik po wyłączeniu udostępniania.

## Surfaces
### S1 Serwer lokalny
- paths: `src-tauri/src/lan.rs`, `src/web.ts`, `src/remote.ts`
- reached by: P1, P4, P6
- input: ścieżka HTTP, klucz sesji, rozmiar i treść żądania
- invariants:
  - I1 Odczyt stanu i wysłanie polecenia wymagają klucza bieżącej sesji. Enforced: `src-tauri/src/lan.rs` `serve`.
  - I2 Żądanie polecenia o deklarowanej długości ponad MAX_BODY jest odrzucane. Enforced: `src-tauri/src/lan.rs` `serve`.
  - I18 Serwer LAN przyjmuje wyłącznie HTTPS. Odcisk wyświetlany operatorowi dotyczy certyfikatu tej sesji. Enforced: `src-tauri/src/lan.rs` `Lan::listen`, `serve` i `src/Phone.tsx`.
- sinks: stan okna, wykonanie akcji na komputerze

### S2 Kanał online
- paths: `src/remote.ts`, `src/remotePolicy.ts`, `src/relay.ts`, `src/wire.ts`, `docs/remote.sql`
- reached by: P4, P5, P6
- input: sesja Supabase, wiadomości Realtime i fragmenty odpowiedzi
- invariants:
  - I3 Host używa prywatnego kanału o nazwie wynikającej z identyfikatora sesji użytkownika. Enforced: `src/remote.ts` `sync`.
  - I4 Dostarczone zasady SELECT i INSERT wiążą temat broadcast z auth.uid(). Enforced: `docs/remote.sql` `remote: read own channel` i `remote: write own channel`.
- sinks: transmisja rozmów i polecenia hosta

### S3 Okno, polecenia Tauri i dane lokalne
- paths: `src/App.tsx`, `src/Phone.tsx`, `src/Panes.tsx`, `src/send.ts`, `src/useWork.ts`, `src/useAppEvents.ts`, `src/Chat.tsx`, `src/remote.ts`, `src-tauri/src/main.rs`, `src-tauri/src/commands/*.rs`, `src-tauri/src/trace.rs`, `src-tauri/src/remove.rs`, `src-tauri/capabilities/*.json`, `src-tauri/tauri.conf.json`
- reached by: P2, P3, P4, P6
- input: nazwa polecenia, argumenty, ścieżki, treść rozmowy i zdarzenia
- invariants:
  - I5 Zdalne polecenia cmd i akcje act wymagają jawnego dopuszczenia i walidacji argumentów przed obsługą. Enforced: `src/remote.ts` `serve` i `src/remotePolicy.ts` `allowed`.
  - I6 Źródło przenoszonego pliku po kanonizacji należy do projektu i nie jest katalogiem głównym ani częścią .git lub .koordo. Enforced: `src-tauri/src/remove.rs` `remove`.
  - I7 Dziennik `.koordo/log.jsonl` zawiera przebieg pracy razem z treścią. Opuszcza komputer tylko u testera, który włączył udostępnianie, i tylko wpisy od chwili zgody. Bez zgody zostaje na komputerze. Przed wysyłką znikają też wartości z plików `.env`, ścieżka katalogu domowego, treść promptów i zmienionych wierszy. Serwer przyjmuje wpisy tylko przy zapisanej zgodzie, a wyłączenie kasuje dane. Przed zapisem wycinane są hasła i klucze o znanych kształtach. Enforced: `src-tauri/src/trace.rs` `clean` i `page`, `src/workLog.ts` `sent` i `pump`, funkcje `submit_work` i `share_work` w bazie oraz `src-tauri/src/publish.rs` `forbidden`.
- sinks: lokalne pliki, historia, logi i operacje procesu Rust

### S4 Agenci i weryfikacja
- paths: `src/state/*.ts`, `src/App.tsx`, `src/send.ts`, `src/useWork.ts`, `src/useAppEvents.ts`, `src/reviewReport.ts`, `src-tauri/src/engine.rs`, `src-tauri/src/check.rs`, `src-tauri/src/server.rs`, `src-tauri/src/main.rs`, `src-tauri/src/commands/run.rs`
- reached by: P2, P3, P4, P6
- input: odpowiedzi agentów, wyniki kontroli, zadania grupowe i definicje skryptów
- invariants:
  - I8 Wynik weryfikacji musi odpowiadać oczekującemu numerowi uruchomienia. Enforced: `src/state/review.ts` `checked`.
  - I9 Grupa ze zgłoszonym błędem nie przechodzi do wspólnej akceptacji. Enforced: `src/state/answers.ts` `applyEvent` i `src/state/review.ts` `settle`.
  - I10 Automatyczna weryfikacja po pracy agenta pomija uruchomienie zmienionych definicji skryptów npm, chyba że wszystkie zmiany to dokładne polecenia z listy `ORDINARY` (np. `next build`). Gdy agent zmienił zależności, `verify` sam je instaluje, ale z `--ignore-scripts`. Po udanych sprawdzeniach `src-tauri/src/stack.rs` `refresh` sam instaluje najnowsze wersje, ale tylko paczek z tablic w tym pliku, i cofa te, z którymi sprawdzenia nie przechodzą. Enforced: `src-tauri/src/check.rs` `verify`.
  - I20 OpenCode poza projektem czyta tylko istniejące foldery, których ścieżki użytkownik sam wpisał i których nie wyłączył w panelu, i nie może w nich pisać. Wiadomości i zlecenia agentów nie otwierają folderów. Enforced: `src/state/posts.ts` `mentionedFolders` i `src/state/prompts.ts` `sendArgs`, `src-tauri/src/engine.rs` `shared`, `src-tauri/src/mcp.rs` `opencode_config`.
- sinks: procesy CLI, pliki projektu, stan zakończenia i kolejka poprawek

### S5 MCP i dostęp do kont
- paths: `src-tauri/src/mcp.rs`, `src-tauri/src/engine.rs`, `src-tauri/src/supabase.rs`, `src-tauri/src/oauth.rs`, `src-tauri/src/vault.rs`, `src-tauri/src/sentry.rs`, `src-tauri/src/skills.rs`
- reached by: P2, P3, P5, P6
- input: konfiguracja serwera, adres, polecenie, wybrane integracje i sesje CLI
- invariants:
  - I11 Token Supabase trafia tylko do konfiguracji rozpoznanej przez official_supabase. Enforced: `src-tauri/src/mcp.rs` `secrets`.
  - I21 Klucze serwerów MCP nie trafiają do parametrów uruchamianych agentów, bo te widać na liście procesów. Idą plikiem w prywatnym folderze tymczasowym albo zmienną środowiskową. Folder znika po pracy, a po przerwanej przy następnym starcie. Inny program na tym samym koncie nadal może je odczytać. Enforced: `src-tauri/src/mcp.rs` `config_to_file`, `codex_servers`, `codex_env`, `clean`.
  - I12 Dodanie nagłówka autoryzacji wymaga zgodności nazwy i adresu oraz braku własnych nagłówków. Enforced: `src-tauri/src/mcp.rs` `authorize`.
  - I19 Na Windows nowe zapisy stanu Resend i Stripe oraz sesji Supabase aplikacji desktopowej wymagają ochrony DPAPI z osobnymi wpisami w Menedżerze poświadczeń. Enforced: `src-tauri/src/vault.rs` `seal`, `src-tauri/src/oauth.rs` `write_store`, `src/remotePolicy.ts` `protectedStorage`.
- sinks: poświadczenia udostępniane narzędziom i operacje na usługach

### S6 Git i wdrożenia
- paths: `src-tauri/src/publish.rs`, `src-tauri/src/worktree.rs`, `src-tauri/src/cloud.rs`, `src-tauri/src/vercel.rs`, `src-tauri/src/railway.rs`, `src-tauri/src/netlify.rs`
- reached by: P2, P3, P5, P6
- input: zmiany plików, gałęzie, konfiguracja dostawcy i wybrane nazwy sekretów
- invariants:
  - I13 Sprzątanie pustej gałęzi odmawia scalenia wykrytych zmian lub dodatkowych commitów. Enforced: `src-tauri/src/worktree.rs` `task_finish`.
  - I14 Publikacja sprawdza chronione nazwy w indeksie i niewysłanej historii. Enforced: `src-tauri/src/publish.rs` `publish` i `forbidden`.
  - I15 Do Worker trafiają wyłącznie wybrane nazwy z listy brakujących sekretów, dla których istnieje lokalna wartość. Enforced: `src-tauri/src/cloud.rs` `send_secrets`.
- sinks: commit, scalenie, zdalne repozytorium i środowisko wdrożeniowe

### S7 Wydanie i aktualizacja
- paths: `.github/workflows/installer.yml`, `src-tauri/src/update.rs`, `src-tauri/src/main.rs`, `src-tauri/src/commands/window.rs`, `src-tauri/tauri.conf.json`
- reached by: P5, P6
- input: numer wersji, metadane GitHuba, instalator Windows i historia Git
- invariants:
  - I16 Aktualizator Windows uruchamia pobrany instalator tylko dla nowszej wersji po sprawdzeniu adresu wydania i SHA-256. Enforced: `src-tauri/src/update.rs` `pick`, `install`, `matches_digest`.
  - I17 Aktualizacja z kopii źródłowej wymaga scalenia fast-forward. Enforced: `src-tauri/src/update.rs` `apply`.
- sinks: wykonanie instalatora, aktualizacja kodu i ponowne uruchomienie

## Global invariants
- G1 Zatrzymane zadanie nie odzyskuje gotowości do wysyłki przez spóźniony wynik weryfikacji. Enforced: `src/state/projects.ts` `stopAll` i `src/state/review.ts` `checked`.
- G2 Brak zarówno kontroli automatycznych, jak i recenzji dla wykrytych zmian pozostawia pracę bez automatycznego scalenia i gotowości do publikacji. Enforced: `src/state/review.ts` `checked`, `decide`, `unverified`.
