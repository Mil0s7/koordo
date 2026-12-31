# Instagram OAuth w Koordo

W aplikacji desktopowej wybierz **MCP → Do podłączenia → Instagram** lub **Zespół → Projekt → Instagram**. Połącz konto Koordo, potem konto firmowe lub twórcy na Instagramie. Logowanie przez Instagram prosi wyłącznie o `instagram_business_basic`. Kafelek służy do połączenia konta. Nie uruchamia serwera MCP ani nie daje dostępu do publikowania, wiadomości lub komentarzy.

## Konfiguracja wdrożenia

1. W [Meta for Developers](https://developers.facebook.com/apps/) dodaj do aplikacji Instagram API z opcją Instagram Login. Skopiuj **Instagram App ID** i **Instagram App Secret** do bezpiecznego magazynu. W trybie testowym dodaj konto testera i zaakceptuj zaproszenie na Instagramie.
2. W ustawieniach Instagram Login dodaj dokładny adres powrotu bez końcowego ukośnika.

   `https://ojhgrbcfranralodgjao.supabase.co/functions/v1/instagram-oauth/callback`

   Przy własnym serwerze użyj domeny tego samego projektu Supabase, który obsługuje konto Koordo. Zmiana serwera wymaga osobnego wdrożenia i wpisu w Meta.
3. W [sekretach Edge Functions](https://supabase.com/dashboard/project/ojhgrbcfranralodgjao/functions/secrets) ustaw `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` oraz `INSTAGRAM_ENCRYPTION_KEY`. Ostatnia wartość to dedykowany losowy klucz o długości 32 bajtów w Base64. Wygeneruj go w menedżerze sekretów. Zachowaj kopię w bezpiecznym magazynie. Zmiana klucza wymaga ponownego połączenia kont lub migracji zaszyfrowanych tokenów.
4. Zastosuj migrację [instagram_oauth](../supabase/migrations/20261231000200_instagram_oauth.sql) w odpowiednim projekcie. Nie stosuj przy okazji niepowiązanych migracji.
5. Z katalogu repozytorium wdroż funkcję poniższym poleceniem. Publiczny GET obsługuje powrót z Instagrama. Każdy POST weryfikuje sesję przez Supabase Auth przed dostępem do tabeli.

```sh
supabase functions deploy instagram-oauth --project-ref ojhgrbcfranralodgjao --no-verify-jwt
```

## Weryfikacja

- Anuluj zgodę w przeglądarce. Aplikacja powinna wrócić do możliwości ponownego połączenia bez zmiany poprzedniego konta.
- Wybierz **Połącz**, zatwierdź zgodę i sprawdź nazwę profilu. Przeglądarka wraca na losowy port lokalny Koordo. Wróć do tego samego projektu po ponownym uruchomieniu aplikacji.
- Sprawdź drugi projekt i inne konto Koordo. Połączenie powinno być widoczne tylko dla tej samej pary użytkownika i projektu.
- Opcja **Odłącz** usuwa zapisane połączenie w Koordo. Cofnięcie uprawnień nadanych aplikacji w Meta wykonuje się osobno w ustawieniach Instagrama.

Identyfikator projektu jest losowy i przechowywany lokalnie dla głównego folderu. Rozmowy tego projektu korzystają z jednego połączenia. Wyczyszczenie danych aplikacji lub przeniesienie katalogu wymaga ponownego połączenia. Po wygaśnięciu tokenu użytkownik loguje się ponownie. Status pokazuje ostatnio potwierdzony profil i termin ważności z Meta. Nie sprawdza w tle, czy użytkownik cofnął zgodę w Instagramie.

Nie umieszczaj kluczy w repozytorium, zmiennych Vite, zrzutach ekranu ani treści czatu. Przy zgłaszaniu błędów nie dołączaj adresu powrotnego z parametrami logowania.
