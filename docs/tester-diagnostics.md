# Diagnostyka integracji

The role of an account is `role` in `public.users`: `user`, `tester` or `admin`. An admin can do
everything a tester can. Change it in the Supabase dashboard. The old `admins` and `tester_grants`
tables are only a backup and no longer give access. Released apps still read the `testers` view.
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

## Analiza nowych zadań z czatu

Jeden przełącznik obejmuje diagnostykę integracji i statystyki czatu. Domyślnie
jest wyłączony. Analiza obejmuje bezpośrednie zadania użytkownika uruchomione
od chwili włączenia, także z kolejki. Nie wczytuje historii. Wyłączenie
usuwa rozpoczęte pomiary i niewysłane wpisy czatu. Trwająca wysyłka może się zakończyć.

Reguły działają lokalnie. Serwer otrzymuje wersję, identyfikator losowy zdarzenia,
usługę, rodzaj agenta, nazwę modelu, wysiłek, tryb solo lub zespół, informację o wznowieniu
rozmowy, czasy (także do startu agenta), tokeny, liczbę numerowanych kroków, obecność pasującej karty
i kategorie sygnałów. Dane są przypisane do konta. Teksty, skróty wiadomości, ścieżki
i identyfikatory projektów pozostają na komputerze. Uwaga ręczna dotyczy wybranej
usługi i kategorii. Jest liczona oddzielnie od uruchomień.

W Ustawienia → Konto administrator widzi sygnały z ostatnich 7 dni.
Wartość 3 / 12 oznacza 3 zadania z danym sygnałem na 12 uruchomień tej usługi
i wersji, włącznie z zadaniami bez sygnałów. Porównuj odsetki przy podobnej liczbie prób.
Zadanie może mieć kilka sygnałów. Raport nie ocenia estetyki ani skuteczności rozwiązania.

- `no_card` oznacza co najmniej trzy numerowane kroki lub komendę bez dopasowanej
  karty w trakcie zadania. Karta mogła pojawić się później. Obecność karty w aplikacji
  nie potwierdza, że tester ją widział. Rozpoznawana jest jedna usługa na zadanie.
- `repeat` porównuje kolejne prośby w projekcie w ciągu 10 minut po uproszczeniu
  odstępów i wielkości liter. Ponowienie może być zamierzone.
- `slow_start` oznacza 15 s do pierwszej aktywności lub tekstu, a `no_activity`
  co najmniej 30 s pracy bez zdarzenia aktywności. Nie dowodzi to zawieszenia.
- `no_answer` oznacza brak końcowej odpowiedzi tekstowej. Sprawdź również
  `agent_error` i `interrupted`. Nieukończone zadania przepadają przy zamknięciu aplikacji.

## Time and tokens

`chat_usage_report()` groups the last 7 days by app version and agent. Admins see it in Settings → Account.
It shows medians and the 90th percentile, so one very long task does not distort the result.

- Tokens cover every model call in one task, without subagents. `input` never includes cached tokens.
- Claude and Cursor report one turn. Codex reports the whole thread, so Koordo subtracts the state
  from before the task. Antigravity and OpenCode are summed per step, Qwen per message.
- `measured` counts tasks with token data. It is empty for older app versions, stopped tasks
  and local servers that do not report usage.
- `start_ms` is the time until the agent reports its session. OpenCode reports it with its first step.
- Local models are sent as `local`. Names that look like file paths are sent as `other`.
- One consent covers integrations and chat statistics. Older, narrower consent does not count.

## Shared work

A separate switch in Settings → Account, off by default, sends the course of the work with chat text.
Koordo reads `.koordo/log.jsonl` of every open chat every 5 seconds (`src/workLog.ts`) and sends new entries
to `runs` (one task of one agent) and `run_events` (its timeline). An eye icon in the left bar shows that sharing is on.

- Only entries written after the consent on this computer are sent.
- Prompts with project memory, session ids, folders and changed lines of code are left out. Answers, steps and
  errors can still quote code or file names.
- Known secret shapes, values from `.env` files and the home folder path are cut out. No filter catches everything.
- Turning sharing off stops sending at once and deletes the data. Without a connection the deletion is retried.
- An entry the server rejects is counted in Settings; it does not hold back the rest. Data is deleted after 14 days.
- Admins see the tasks in the Sentry channel of the Koordo repository, under Tasks.

Automatic Sentry reports require a verified tester or admin and a separate per-account consent.
An old device-wide preference is ignored. Regular users can still prepare a manual report.
Work log reads start at the later of consent or role verification in the current session.
This intentionally skips unsent chat lines from earlier sessions on a shared device.
On failed role verification, collection pauses until the next successful check.

Task summaries on `agent_done` count steps, consecutive repetitions, failures, image events and
error mentions. Times measure logged events, not streaming tokens. A long gap can be normal work.
`cli_exit` records process lifetime, exit code if available, early closure and unfinished MCP calls.
`mcp_call` measures Codex calls with matching start and completion ids. No arguments or results are included.

An additional switch under work sharing enables `performance`. Counters are grouped by active project,
roughly once per visible minute and when leaving a project after five seconds. They cover the whole window,
including background commands. Only button counts are captured, never labels, typed text or coordinates.
The longest command is identified by its operation name. A stall means a one-second timer ran at least
250 ms late and less than 30 s late. Windows CPU is per core and can exceed 100%. Memory is the backend
working set in MiB. Neither includes WebView or CLI children. Up to 30 samples wait in memory.
Turning off measurements drops pending samples. Turning off work sharing also deletes stored work data.

### Compare releases over seven days

Compare similar workloads and check sample counts. A successful process does not establish that the user
achieved their goal. Earlier versions lack summaries and may undercount individual failures.

```sql
with attempts as (
  select r.id,r.version,r.agent,r.status,r.ended_at-r.started_at as elapsed,
    bool_or(e.kind in ('tool_failed','subagent_failed','agent_error','command_failed')) as issue,
    bool_or(e.kind = 'chat_issue') as mentioned,
    bool_or(e.kind = 'verify' and e.data @> '{"checks":[{"ok":false}]}') as check_failed,
    bool_or(e.kind = 'agent_done' and e.data ? 'summary') as measured
  from public.runs r left join public.run_events e on e.run_id=r.id and e.user_id=r.user_id
  where r.started_at >= now() - interval '7 days' and r.status <> 'running'
  group by r.id
)
select version,agent,count(*) as tasks,count(*) filter(where measured) as with_summary,
  count(*) filter(where status='failed') as failed,count(*) filter(where status='stopped') as stopped,
  count(*) filter(where status='done' and issue) as done_with_errors,
  count(*) filter(where mentioned) as chat_mentions,count(*) filter(where check_failed) as failed_checks,
  round((100*avg((status='failed')::int)),1) as failure_percent,
  round((percentile_cont(0.9) within group (order by extract(epoch from elapsed)))::numeric,1) as p90_seconds
from attempts group by version,agent order by version desc,tasks desc;
```

### Finding problems in completed tasks

The main agent can finish with `done` after a failed attempt. Check the timeline for these events.

- `tool_failed` with `source = subagent_log` records Antigravity error entries and nonzero command exits
  from Antigravity and Codex subagents. A nonzero exit can be expected, for example when a search has no matches.
  The event includes the subagent id, step and exit code when available. It excludes raw command output.
- `subagent_failed` points to a failed `agent_sub` state.
- `chat_issue` points to an agent answer containing a known error phrase. It can be a quote or a resolved
  problem. Multiple mentions in one answer produce one event. The original message stays in `agent_text`.

```sql
select e.at, r.agent, r.status, e.run_id, e.kind, e.data, original.data->>'text' as answer
from public.run_events e
left join public.runs r on r.id = e.run_id and r.user_id = e.user_id
left join public.run_events original on original.id::text = e.data->>'event_id'
  and original.user_id = e.user_id and original.run_id = e.run_id
where e.received_at >= now() - interval '24 hours'
  and e.kind in ('chat_issue', 'subagent_failed', 'tool_failed', 'agent_error')
order by e.at desc limit 100;
```
