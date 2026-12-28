# Logowanie do Koordo przez GitHub i Google

1. W [ustawieniach adresów Supabase](https://supabase.com/dashboard/project/ojhgrbcfranralodgjao/auth/url-configuration) dodaj do Redirect URLs wpis `http://127.0.0.1:*/account/*`. Zachowaj istniejące wpisy i Site URL. Koordo losuje port oraz ścieżkę przy każdej próbie.
2. Utwórz [aplikację OAuth GitHub](https://github.com/settings/applications/new) i [klienta Google typu Web application](https://console.cloud.google.com/auth/clients). W obu panelach ustaw adres powrotu na `https://ojhgrbcfranralodgjao.supabase.co/auth/v1/callback`. Dla własnego projektu użyj jego adresu z panelu Supabase.
3. W [Supabase Auth](https://supabase.com/dashboard/project/ojhgrbcfranralodgjao/auth/providers) włącz każdego dostawcę z jego Client ID i Client Secret. Sekrety pozostają w panelu dostawcy i Supabase. Nie wpisuj ich do aplikacji ani do remote.json.
4. Otwórz ponownie Ustawienia → Konto. Sprawdź logowanie i wylogowanie u obu dostawców oraz anulowanie w trakcie autoryzacji. Po ponownym uruchomieniu aplikacji konto powinno pozostać zalogowane, jeśli wcześniej nie wybrano wylogowania.

Dokumentacja Supabase obejmuje [GitHub](https://supabase.com/docs/guides/auth/social-login/auth-github), [Google](https://supabase.com/docs/guides/auth/social-login/auth-google) i [dozwolone przekierowania](https://supabase.com/docs/guides/auth/redirect-urls).
