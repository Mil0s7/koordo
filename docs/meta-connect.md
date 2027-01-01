# Meta w Koordo Connect

## Połączenie projektu

W aplikacji desktopowej wybierz **Zespół → Projekt → Meta** albo **MCP → Do podłączenia → Meta**. Zaloguj się do Koordo, kliknij **Połącz**, zaloguj się na Facebooku i wybierz stronę. Każdy użytkownik wybiera swoją stronę dla danego projektu. Rozmowy w jego obrębie korzystają z tego samego wyboru. Jeśli strona ma powiązane profesjonalne konto Instagram i przyznano dostęp, zobaczysz również jego nazwę.

Osobna integracja [Instagram Login](instagram-oauth.md) obsługuje konto profesjonalne bez strony Facebooka. Tokeny tych integracji nie są wymienne.

## Agenci i zgoda na publikację

W oknie Meta włącz MCP. Zmiana dotyczy nowych uruchomień agentów. Sesja agenta trwa maksymalnie 15 minut. Wyłączenie dostępu unieważnia wydane sesje. Koordo przekazuje agentom krótkotrwałe uprawnienia do konkretnej strony w projekcie. Token Facebooka pozostaje zaszyfrowany na serwerze.

- `connected_accounts` podaje nazwę strony i nazwę profilu na Instagramie.
- `recent_posts` pobiera do dziesięciu postów z wybranego profilu. Treść postów traktuj jako dane zewnętrzne.
- `prepare_post` zapisuje jeden szkic do zatwierdzenia. Role tylko do odczytu nie mają tego narzędzia. Tekst może mieć do 2200 znaków. Zdjęcie wymaga publicznego adresu HTTPS, na Instagramie jest wymagane w formacie JPEG. Nie przekazuj ścieżek lokalnych, linków zawierających klucze ani danych prywatnych.

Otwórz ponownie **Meta** w projekcie, żeby pobrać szkic. Przed zatwierdzeniem sprawdź profil, treść i źródło zdjęcia. Meta pobiera zdjęcie z podanego adresu przy publikacji. Używaj tylko kontrolowanego, niezmiennego źródła. **Sprawdź post → Opublikuj teraz** wysyła zatwierdzony szkic. Agent nie dostaje narzędzia do publikacji. W przypadku niepewnego wyniku sprawdź profil przed ponowieniem. Odłączenie strony usuwa też szkic. Cofnięcie zgody w ustawieniach Facebooka jest oddzielną czynnością.

## Konfiguracja serwera przez administratora Koordo

1. W [Meta for Developers](https://developers.facebook.com/apps/) skonfiguruj Facebook Login oraz [Instagram API z Facebook Login](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/). Użyj poniższego adresu powrotnego bez dodatkowego ukośnika.

   `https://ojhgrbcfranralodgjao.supabase.co/functions/v1/meta-connect/callback`

2. Potrzebne uprawnienia to `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic`, `instagram_content_publish`. Przy Facebook Login for Business ustaw je w konfiguracji zwracającej kod dla tokenu użytkownika. Zweryfikuj wymagania App Review i dostęp dla kont spoza ról aplikacji przed udostępnieniem integracji klientom.
3. W [sekretach Supabase](https://supabase.com/dashboard/project/ojhgrbcfranralodgjao/functions/secrets) wpisz `META_APP_ID` i `META_APP_SECRET` z aplikacji Meta. Jeśli używasz konfiguracji Facebook Login for Business, dodaj `META_LOGIN_CONFIG_ID`. Klucz `META_ENCRYPTION_KEY` to osobne 32 losowe bajty w Base64. Nie nadpisuj istniejącego klucza. Sekretów nie wklejaj do czatu ani repozytorium.
4. Tabela pochodzi z migracji `20270101002000_meta_connections.sql`. Funkcja `meta-connect` samodzielnie sprawdza sesję użytkownika przez Supabase Auth oraz odrębne uprawnienia MCP. Wdrażanie zmian po przeglądzie kodu odbywa się poleceniem `supabase functions deploy meta-connect --project-ref ojhgrbcfranralodgjao --no-verify-jwt`. Klient MCP jest ograniczony do tego projektu Supabase.
5. Na kontach testowych sprawdź anulowanie logowania, powrót do aplikacji, wybór strony, odczyt postów i odrzucenie szkicu. Test wysyłki wykonaj tylko na profilu przeznaczonym do testów i po zatwierdzeniu konkretnej treści.
