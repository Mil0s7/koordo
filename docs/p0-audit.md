# Koordo — stabilność i bezpieczeństwo

Przegląd z 20 grudnia 2026 r. obejmuje kod z cb40c57 i lokalne poprawki. Środowiskiem testowym był Windows. Zmiany nie wymagają migracji danych. Nie opublikowano wydania.

## 1. Zakres audytu

Prześledzono zlecenie od kolejki i sesji agenta przez sprawdzenia, poprawki i recenzję po scalenie oraz proponowanie publikacji. Sprawdzono też zapis historii i logów, obsługę procesów, uprawnienia ról, MCP, operacje na plikach, serwer LAN, aktualizacje Windows oraz przekazywanie sekretów i przygotowanie publikacji.

## 2–3. Ustalenia i poprawki

| Obszar | Zaobserwowany problem | Zmiana |
|---|---|---|
| Weryfikacja | Brak kontroli i recenzenta pozwalał zakończyć zadanie jako sprawdzone. Błąd wywołania weryfikacji mógł trafić do recenzenta. | Stan „Nie zweryfikowano” pozostawia zadanie otwarte, bez automatycznego scalenia i sugestii wysyłki. Dotyczy też pominięcia jedynej recenzji. |
| Praca równoległa | Po błędzie jednego agenta wyniki pozostałych mogły przejść do wspólnej akceptacji. | Błąd pozostaje w stanie grupy niezależnie od kolejności odpowiedzi. Po zakończeniu grupy użytkownik dostaje komunikat i może sprawdzić zmiany. |
| Git i restart | Sprzątanie pozornie pustej gałęzi mogło utworzyć commit. Po restarcie oczekujące scalenie ruszało samoczynnie. | Pusty komunikat zleca wyłącznie sprzątanie pustej gałęzi. Zmiany lub dodatkowe commity zatrzymują operację. Wznowienie czeka na użytkownika. Przyciski publikacji są ukryte podczas scalenia i usuwane po błędzie. |
| Procesy | Stop usuwał wynik z kolejki, a uruchomione sprawdzenie mogło dalej pracować. Długi log obciążał pamięć. | Anulowanie dociera do Rust. Proces jest zatrzymywany i kolejne kontrole nie startują. Końcówka logu tekstowego ma limit 64 KiB. Pełne odpowiedzi JSON są obsługiwane osobno. |
| Skrypty | Po utracie kopii skryptów przy restarcie możliwe było ich automatyczne uruchomienie. Dodanie pierwszego skryptu nie blokowało żądania uruchomienia serwera. | Brak kopii przy obecności skryptów wymaga ręcznej kontroli. Automatyczny start serwera wymaga zgodności skryptów, również gdy wcześniej ich nie było. |
| Dane | Log diagnostyczny zapisywał treść rozmów, polecenia i wyjście kontroli. Filtr Git nie obejmował niektórych plików lokalnych. | Nowe wpisy diagnostyczne zawierają wybrane metadane. Filtr pomija m.in. historię, stan Resend, pliki logowania i lokalne warianty .dev.vars. Gdy plik chroniony jest już w indeksie lub niewysłanej historii, publikacja może wymagać interwencji. |
| Aktualizacje | Kontrola adresu i rozmiaru nie potwierdzała zgodności pobranych bajtów. | Instalacja wymaga nowszej wersji, adresu z właściwego wydania, HTTPS oraz zgodności SHA-256 z metadanymi GitHuba. Każde pobranie ma osobny katalog tymczasowy. |

W projekcie bez skryptów pozytywna recenzja nadal może wystarczyć. Bez recenzenta mogą wystarczyć zaliczone sprawdzenia. Użytkownik nadal dysponuje ręcznymi przyciskami wdrożenia. Gdy skrypty zmieniono lub brakuje zależności, należy je sprawdzić, uruchomić projekt ręcznie i ponowić zadanie.

## 4–5. Regresje i integracja

Przed poprawkami odtworzono m.in. błędną gotowość, przejście części grupy, samoczynne wznowienie scalenia, niebezpieczne sprzątanie gałęzi, utratę kopii skryptów, zapis treści logów, pominięcia filtra publikacji, akceptację metadanych bez sumy, start anulowanego polecenia i nadmierny log.

- Testy TypeScript obejmują obie kolejności zakończenia grupy, brak i pominięcie recenzji, stan po restarcie, spóźniony wynik po zatrzymaniu, limit poprawek i powrót do koordynatora.
- Testy Rust używają m.in. lokalnego repozytorium Git z konfliktem, tymczasowego projektu npm z błędem i poprawką, uruchomionego procesu Node, fikcyjnych danych prywatnych i zmienionych bajtów pliku. Test LAN wykonuje lokalne żądania z kluczem i bez niego.
- Test aktualizacji pobiera wyłącznie publiczne metadane GitHuba. Nie uruchamia instalatora. Suma pochodzi z [metadanych zasobu wydania](https://docs.github.com/en/rest/releases/assets). Nie zastępuje niezależnego podpisu wydawcy.

## 6. Weryfikacja końcowa

| Polecenie | Wynik |
|---|---|
| `npm test` | 78 testów TypeScript i 78 Rust zaliczonych. 24 testy Rust domyślnie pomijane. |
| `npm run build` i `npm run build:site` | Obie kompilacje przeszły. Vite ostrzega o rozmiarze głównego pakietu. |
| `node_modules\.bin\tauri.cmd build --no-bundle -- --offline --locked` | Zbudowano aplikację Windows bez instalatora. Tauri ostrzega o końcówce identyfikatora .app na macOS. |
| `git diff --check` | Bez błędów. Git ostrzega o konwersji LF do CRLF. |

Dwa z 24 pomijanych testów uruchomiono oddzielnie z dostępem do sieci. Przeszły `update::tests::reads_the_live_release` oraz `server::tests::live_serves_and_stops` z instalacją testowej zależności npm, startem lokalnego serwera i kontrolą zamknięcia portu. Łącznie 158 zaliczonych, 22 nieuruchomione.

## Ryzyka odnotowane przed kolejną serią poprawek

Poniższa lista ma charakter historyczny. Zmiany w ochronie danych Windows, uprawnieniach i HTTPS opisuje [aktualizacja przeglądu zabezpieczeń](security-controls-review.md).

1. Historia rozmów i tokeny Resend pozostają lokalnymi plikami. Dotychczasowe logi mogą zawierać dane prywatne. Nie zmieniano istniejących danych użytkownika. Kolejnym krokiem jest migracja tokenów do systemowego magazynu poświadczeń z obsługą odzyskiwania. Nie udostępniać surowych logów ani historii.
2. LAN używa HTTP i klucza sesji. Należy ograniczyć go do zaufanych sieci. Połączenia zdalne wymagają osobnego sprawdzenia na dwóch urządzeniach. Uprawnienia zintegrowanych serwerów MCP zależą od konta. Ograniczenia narzędzi trzeba potwierdzić osobno dla każdego CLI.
3. Programiści z jednej grupy pracują na wspólnych plikach. Wykrywanie zmian używa czasu modyfikacji i listy usunięć Koordo. Brakuje pełnej izolacji równoległych zapisów. Zatrzymanie nie cofa wykonanych zapisów ani rozpoczętych operacji zewnętrznych.
4. Zaufanie do skryptów npm obejmuje porównanie definicji w package.json. Kod uruchamiany przez skrypty i zależności wymaga zaufanego projektu. Filtr Git nie jest kompletnym skanerem sekretów. Osobnej próby na kontach testowych wymagają rzeczywiste publikacje, uprawnienia MCP i wdrożenia.
5. Nie przeprowadzono ręcznego testu interfejsu ani instalacji aktualizacji, testów macOS i Linux, pełnego scenariusza z płatnymi agentami ani audytu zewnętrznego. Przed wydaniem pozostają podpisywanie instalatorów i próba aktualizacji w odizolowanym środowisku.
