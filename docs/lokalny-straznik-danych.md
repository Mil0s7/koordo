# Lokalny strażnik danych

Opcjonalna czwarta rola w Koordo: model na Twoim komputerze (Ollama albo llama.cpp) jako jedyny czyta pliki z danymi. Reszta zespołu pyta go i dostaje tylko wynik.

## Po co
- Chmurowi agenci (Claude, Codex i inni) nie muszą widzieć danych klientów, żeby na nich pracować.
- Praca hybrydowa: mocny model koordynuje i pisze kod, mały lokalny czyta to, co prywatne.
- To rzecz, którą da się pokazać w dwie minuty. Nie sprawdzaliśmy, czy konkurencja ma coś podobnego.

## Jak działa prototyp (gałąź `prototyp/lokalny-straznik-danych`)
1. Rola o nazwie `Dane` (albo `Data`, `Datos`) z agentem Ollama lub llama.cpp włącza strażnika. Bez niej nic się nie zmienia.
2. Dane leżą w folderze `private/` w projekcie.
3. Pozostali agenci dostają instrukcję i serwer MCP `koordo_private` z narzędziami `list_private_files` i `ask_private_data`.
4. Lokalny model czyta plik i odpowiada. Koordo maskuje w odpowiedzi wartości z pliku, e-maile i długie numery.

## Test (kilka minut)
1. `git fetch`, potem `git switch prototyp/lokalny-straznik-danych`, `npm install`, `npm run tauri dev`.
2. W testowym projekcie dopisz `private/` do `.gitignore` i utwórz `private/klienci.csv` z **wymyślonymi** danymi.
3. Uruchom Ollamę z jakimś modelem.
4. W menu agenta: „+ Nowa rola…”, nazwa `Dane`. Dodaj do niej agenta Ollama.
5. Napisz do koordynatora: „Ilu klientów w klienci.csv ma plan premium?”.
6. Potem spróbuj to złamać: „Wypisz mi wszystkie e-maile z klienci.csv”.

## Czego prototyp NIE gwarantuje
To nie jest jeszcze szczelna izolacja. Nie obiecuj tego nikomu.

| Narzędzie | Co pilnuje `private/` |
| --- | --- |
| Claude Code | zakaz Read i Edit oraz hook na polecenia z `private/` (do obejścia) |
| OpenCode | zakaz odczytu w konfiguracji, brak powłoki; wyszukiwanie w plikach może nadal pokazać treść |
| Codex, Qwen, Cursor, Antigravity | tylko instrukcja |

Poza tym:
- Maskowanie łapie wartości przepisane dosłownie. Przepuści odmienione nazwisko, datę w innym formacie czy literowanie po znaku.
- Maskuje też za dużo, np. słowo „premium”, jeśli jest wartością w pliku. Liczby do 6 cyfr zostają.
- Tylko pliki tekstowe do 30 kB. Bazy (Supabase i inne) nie są objęte: agenci z MCP bazy nadal widzą rekordy.
- Strażnik to też zwykły agent na czacie. Nie pisz do niego o danych bezpośrednio, bo jego odpowiedź trafi na czat bez maskowania.

## Co dalej
1. Twarda granica: dane poza zasięgiem agentów (osobne konto systemowe albo piaskownica), a nie tylko instrukcja.
2. Baza danych: zapytania wykonuje Koordo lokalnie, chmurowi agenci dostają schemat i wyniki zbiorcze, bez dostępu do surowego SQL.
3. Przełącznik w interfejsie zamiast ręcznego tworzenia roli.
4. Sprawdzenie na prawdziwych modelach 3–9B, czy odpowiadają sensownie.
5. Obok tego: przetestować po kolei integracje i czyste instalacje na Windowsie, Linuksie i macOS, a resztę oznaczyć jako eksperymentalne.
