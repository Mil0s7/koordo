# Diagnostyka integracji

Administrator ma dostęp do diagnostyki z racji swojej roli. Pozostałym testerom
administrator dodaje identyfikator konta z Auth do public.tester_grants (user_id).
Widok public.testers sprawdza dostęp aktualnego użytkownika z obu źródeł.
Każdy sam włącza wysyłkę na swoim urządzeniu w Ustawienia → Konto.
Utrata ostatniej uprawnionej roli kasuje dane diagnostyczne. Zgoda na Sentry jest osobna.

W edytorze SQL Supabase można sprawdzić ostatnią dobę.

```sql
select operation, version, result, count(*) as attempts,
       count(*) filter (where rendered is false) as check_ui,
       round(avg(duration_ms)) as avg_ms
from public.integration_events
where received_at >= now() - interval '24 hours'
group by operation, version, result
order by check_ui desc, attempts desc;
```

Wartość false oznacza brak dopasowania treści błędu do bloku komunikatu przez 5 sekund
na kartach Supabase, Cloudflare, Vercel, Netlify i Railway. Komunikat mógł pojawić się
później lub w innej formie. Wartość null oznacza brak pomiaru. Dopasowanie odbywa się lokalnie.
Wynik ok oznacza ukończenie polecenia bez jawnego błędu. Pusta tablica daje wynik empty.
Operacje w tle również są liczone. Czas odbioru może różnić się od czasu operacji.

Kolejka mieści 300 zdarzeń w pamięci. Wylogowanie, zamknięcie aplikacji lub wyłączenie
diagnostyki usuwa niewysłane zdarzenia. Wysyłka obejmuje do 50 zdarzeń jednocześnie.
Serwer usuwa wpisy starsze niż 14 dni co godzinę.
