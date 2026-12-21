# Koordo — przegląd zabezpieczeń przed betą

20 grudnia 2026 r. • Windows • baza Git `cb40c57` wraz z lokalnymi zmianami P0

**Rekomendacja dla wydania** — wstrzymać szeroką betę z dostępem zdalnym do czasu potwierdzenia izolacji kont oraz zakresu zdalnego sterowania. Do prób lokalnych użyć odrębnego konta i projektu bez danych produkcyjnych. Nie ustalono, czy zasady z repozytorium działają na wdrożonej instancji Supabase.

## Aktualizacja po wdrożeniu trzech P0

Zaktualizowano [model zagrożeń](../THREAT-MODEL.md). Sekcje poniżej opisują pierwotny przegląd 19 reguł sprzed zmian. Ten aneks podaje wyniki nowego przebiegu dla pięciu brakujących testów, HTTPS i ochrony poświadczeń.

| Reguły | Nowy dowód | Granica weryfikacji |
|---|---|---|
| I1, I2, I18 | `lan::tests::needs_the_key_and_passes_calls` sprawdza HTTPS z certyfikatem sesji, zgodność odcisku SHA-256, brak odpowiedzi HTTP na połączenie jawnym tekstem, odpowiedź 413 dla limitu + 1 oraz wyłączenie serwera. | Klient Rust na pętli lokalnej. Na telefonie trzeba porównać cały odcisk przed dopuszczeniem certyfikatu. Jeżeli urządzenie nie umożliwia porównania, przerwać połączenie. |
| I3, I4 | `src/remotePolicy.test.ts` sprawdza nazwę i prywatność kanału dla dwóch różnych identyfikatorów oraz definicje obu polityk w SQL. | Test kontraktu pliku SQL nie wykonuje zapytań w Supabase. Nadal potrzebna jest próba na dwóch kontach. |
| I5 | `src/remotePolicy.ts` dopuszcza wybrane akcje i odczyty statusu. Testy obejmują obie ścieżki, nieznane polecenia, mieszane pola, argumenty i wybór projektu. | Link umożliwia czytanie wspólnego stanu i zlecanie pracy agentom. Ich uprawnienia pozostają istotne. |
| I15 | `cloud::selects_only_requested_missing_secrets` używa danych syntetycznych. Pomijane są nazwy istniejące, niewybrane, niedostępne i puste wartości. | Bez wysyłania sekretów do dostawcy. |
| I19 | `oauth::tests::migrates_local_tokens` testuje odczyt po migracji, zachowanie projektu, duży token i błąd danych. Test TypeScript obejmuje migrację sesji oraz odmowę zapisu po błędzie ochrony. | Fikcyjne dane i osobny wpis w Menedżerze poświadczeń Windows. Nie testowano logowania na rzeczywistym koncie. |

Na Windows [DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata) chroni dane Resend i Stripe oraz sesję Supabase aplikacji desktopowej. Dodatkowe losowe sekrety trafiają do [Menedżera poświadczeń](https://learn.microsoft.com/en-us/windows/win32/api/wincred/nf-wincred-credwritew). Nie obejmuje to historii, tokenów zewnętrznych CLI, logowania witryny ani zawartości .env. Starsze wersje Koordo nie odczytają zmigrowanego formatu. Nie usuwać wpisów Koordo/Resend, Koordo/Stripe i Koordo/Remote.

Weryfikacja obejmowała 82 testy TypeScript, 79 testów Rust i oddzielny test z sesją Windows. Łącznie 162 zaliczone, 24 pozostały niewykonane. Przeszły kompilacje desktopowa i zdalna, Tauri bez instalatora oraz `git diff --check`. Ostrzeżenia dotyczą m.in. rozmiaru pakietu Vite, identyfikatora macOS i wycofywanego dostawcy ring w rustls. Nie wykonano testów na fizycznym telefonie ani pełnego testu usług produkcyjnych.

## Metoda i zakres dowodów sprzed wdrożenia

Porównano wszystkie 19 reguł [modelu zagrożeń](../THREAT-MODEL.md) z kodem, asercjami i zachowanym wynikiem wcześniejszych testów. Numery w tabeli dotyczą wersji roboczej. W zakresie są wszystkie siedem obszarów modelu. Poza zakresem są poszukiwanie nowych podatności, testy penetracyjne, audyt zależności oraz niezależna weryfikacja infrastruktury dostawców.

**Test** oznacza, że co najmniej jeden istotny przypadek reguły ma zaliczony test w poprzednim przebiegu. **Kod** oznacza, że znaleziono implementację, ale w sprawdzonych wynikach brakuje bezpośredniego testu reguły. Obie kategorie opisują siłę dowodu. Nie są oceną dotkliwości ani gwarancją bezpieczeństwa.

Wcześniejszy log `koordo-p0-final.log` podaje 78 testów TypeScript i 78 Rust bez błędów oraz 24 pominięte w domyślnym przebiegu. [Raport P0](p0-audit.md) dokumentuje osobno dwa zaliczone testy online. Log nie identyfikuje dokładnej zawartości niezacommitowanych plików. Nie przypisuję tym wynikom statusu świeżego testu bieżącej wersji.

W czasie przeglądu silnik Docker był niedostępny. Brak potwierdzonej izolacji systemu plików, sieci, poświadczeń i zasobów wymaganej przez instrukcję Cloudflare. Nie uruchamiano kodu aplikacji, procesów agentów, instalacji, publikacji ani operacji na kontach. Przeszedł `git diff --check` dla śledzonych zmian.

## Macierz dowodów

Ścieżki plików Rust są względem `src-tauri/src/`. Łącznie 14 reguł z wcześniejszym testem co najmniej jednego przypadku i 5 ocenionych wyłącznie statycznie.

| Reguła | Dowód | Punkt kontroli i granica potwierdzenia |
|---|---|---|
| I1 | Test | `lan.rs:164` • `needs_the_key_and_passes_calls` sprawdza odmowę bez klucza lub ze złym kluczem oraz dozwolony odczyt i polecenie. HTTP wymaga zaufanej sieci zgodnie z README. |
| I2 | Kod | `lan.rs:14,166` • limit deklarowanego rozmiaru polecenia wynosi 16 MiB. Sprawdzić zachowanie na granicy limitu i zwrot 413 powyżej niej. |
| I3 | Kod | `src/remote.ts:80` • klient tworzy prywatny kanał według identyfikatora sesji. Potwierdzić zmianę konta i wyłączenie udostępniania. |
| I4 | Kod | `docs/remote.sql:6–12` • obie polityki porównują temat z identyfikatorem użytkownika. Sam skrypt nie dowodzi konfiguracji serwera. |
| I5 | Kod | `src/remote.ts:26–38` • warunek HOST_ONLY poprzedza invoke na ścieżce cmd. Osobną ścieżkę act należy uwzględnić przy zatwierdzaniu zakresu funkcji zdalnych. |
| I6 | Test | `remove.rs:23` • `removes_only_inside_the_project` obejmuje dozwolone przeniesienie, katalog główny, .git i plik zewnętrzny. Brakuje osobnego potwierdzenia dla .koordo. |
| I7 | Test | `trace.rs:9` • `appends_lines_and_ignores_the_folder` potwierdza odrzucenie przykładowych treści i zachowanie numeru uruchomienia. Historia rozmów i stare logi mają odrębny cykl życia. |
| I8 | Test | `src/state.ts:1160` • test pracy programisty sprawdza spóźniony wynik po zatrzymaniu. Dodać sprawdzenie podczas kolejnego aktywnego zadania. |
| I9 | Test | `src/state.ts:1082–1094` • test równoległych programistów obejmuje błąd każdego z dwóch uczestników. Nie mierzy konfliktów zapisów do wspólnego pliku. |
| I10 | Test | `check.rs:198` • `finds_changes_and_refuses_new_scripts` obejmuje zmianę skryptów i brak kopii. Porównanie dotyczy definicji npm. |
| I11 | Test | `mcp.rs:173,368` • `supabase_token_goes_only_to_the_official_package` sprawdza kwalifikację konfiguracji. Nie wykonuje połączenia z produkcyjnym kontem. |
| I12 | Test | `mcp.rs:185,380` • `key_goes_only_to_the_official_server` porównuje nazwę i adres. Sprawdzić też zachowanie istniejących nagłówków. |
| I13 | Test | `worktree.rs:150` • `a_task_gets_a_branch_and_comes_back_merged` obejmuje pustą gałąź i odmowę sprzątania przy zmienionym pliku. Potwierdzić osobno czystą gałąź z dodatkowym commitem. |
| I14 | Test | `publish.rs:78,280` • `excludes_local_state_and_auth_files` i `keeps_secrets_at_home` sprawdzają filtr oraz dane syntetyczne. Test publikacji był pominięty. |
| I15 | Kod | `cloud.rs:239–254` • lista wysyłana do Wrangler jest przecięciem wyboru, brakujących nazw i lokalnych wartości. Test odczytu publicznych nazw nie potwierdza wysyłki sekretów. |
| I16 | Test | `update.rs:32,87,103` • testy metadanych i bajtów instalatora potwierdzają wybrane warunki. Suma i plik pochodzą z GitHuba. Podpis wydawcy wymaga osobnego potwierdzenia. |
| I17 | Test | `update.rs:125,142` • `finds_and_takes_news` obejmuje poprawny fast-forward. Dodać lokalny przypadek rozbieżnych historii i kontrolę zachowania własnych zmian. |
| G1 | Test | `src/state.ts:1159,1276` • testy stanu potwierdzają usunięcie gotowości oraz ignorowanie późnego wyniku. `stops_running_check` sprawdza osobno proces Node. Nie potwierdzono całego przejścia przez interfejs Tauri. |
| G2 | Test | `src/state.ts:1137,1159,1208` • brak recenzenta i kontroli pozostawia zadanie otwarte. Pominięcie jedynej recenzji nie daje gotowości. Ręczne wdrożenie jest odrębną decyzją operatora. |

## Kryteria decyzji o wydaniu

| Kolejność | Odpowiedzialność | Wymagany wynik |
|---|---|---|
| 1. Dostęp zdalny | Opiekun Supabase i aplikacji | W środowisku testowym dwa konta widzą wyłącznie własne dane i sterują wyłącznie własną sesją. Po wylogowaniu lub wyłączeniu udostępniania host przestaje realizować polecenia. Zachować zanonimizowane wyniki i wersję polityk. |
| 2. Sterowanie z przeglądarki | Opiekun klienta i hosta | Zatwierdzona lista dozwolonych czynności dla LAN i Realtime. Testy obu ścieżek cmd oraz act, kontroli HOST_ONLY i limitu rozmiaru. |
| 3. Sekrety i konta | Opiekun integracji | Na sztucznych danych lokalny odbiornik testowy dostaje wyłącznie wybrane brakujące nazwy i odpowiadające im wartości. W logach brak treści sekretów. Uzgodnić ochronę lokalnych tokenów i retencję historii przed udostępnieniem komputerów wielu osobom. |
| 4. Wydanie Windows | Opiekun wydania | W jednorazowej maszynie wirtualnej potwierdzić tożsamość wydawcy, aktualizację poprawnej wersji, przerwanie przy niezgodności pliku oraz zachowanie danych operatora. |
| 5. Powtarzalność | Opiekun testów | Powiązać testy z konkretnym drzewem źródeł. W izolacji powtórzyć testy lokalne, restart i zatrzymanie z interfejsu. Zapisać osobno przypadki pominięte wraz z przyczyną. |

Do czasu spełnienia tych kryteriów wynik pozostaje częściowy. Nie potwierdzono założeń dotyczących jednoosobowego konta systemowego, dostępności LAN wyłącznie w zaufanej sieci ani aktywnych zasad Supabase. Brak dowodu testowego nie oznacza stwierdzonego naruszenia.
