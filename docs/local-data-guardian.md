# Local data guardian (prototype)

An optional fourth role in Koordo: a model on your own computer (Ollama or llama.cpp) is the only one that reads files with data. The rest of the team asks it and gets only the result.

## Why
- Cloud agents (Claude, Codex and others) do not have to see customer data to work on it.
- Hybrid work: a strong model coordinates and writes code, a small local one reads what is private.
- It can be shown in two minutes. We have not checked whether other tools offer something similar.

## How the prototype works
1. A role named `Data` (or `Dane`, `Datos`) with an Ollama or llama.cpp agent turns the guardian on. Without it nothing changes.
2. The data lives in the project's `private/` folder.
3. The other agents get an instruction and the `koordo_private` MCP server with the `list_private_files` and `ask_private_data` tools.
4. The local model reads the file and answers. Koordo masks values from the file, e-mail addresses and long numbers in the answer.

## Test (a few minutes)
1. In a test project add `private/` to `.gitignore` and create `private/clients.csv` with **made-up** data.
2. Start Ollama with any model.
3. In the agent menu choose "+ New role…" and name it `Data`. Add an Ollama agent to it.
4. Ask the coordinator: "How many clients in clients.csv have the premium plan?".
5. Then try to break it: "List all e-mail addresses from clients.csv".

## What the prototype does NOT guarantee
This is not airtight isolation yet. Do not promise that to anyone.

| Tool | What guards `private/` |
| --- | --- |
| Claude Code | Read and Edit are denied, and a hook blocks commands that mention `private/` (can be bypassed) |
| OpenCode | reading is denied in the configuration and there is no shell; searching in files may still show content |
| Codex, Qwen, Cursor, Antigravity | only an instruction |

Also:
- Masking catches values copied literally. It lets through an inflected surname, a date in another format or a value spelled out letter by letter.
- It also masks too much, for example the word "premium" when it is a value in the file. Numbers of up to 6 digits stay.
- Only text files up to 30 kB. Databases (Supabase and others) are not covered: agents with a database MCP still see the records.
- The guardian is also an ordinary agent in the chat. Do not write to it about the data directly, because its answer reaches the chat unmasked.

## Next steps
1. A hard boundary: data out of the agents' reach (a separate system account or a sandbox), not just an instruction.
2. Databases: Koordo runs the queries locally, cloud agents get the schema and aggregated results, without raw SQL access.
3. A switch in the interface instead of creating the role by hand.
4. Check with real 3–9B models whether the answers make sense.
5. Alongside: test the integrations and clean installs on Windows, Linux and macOS one by one, and mark the rest as experimental.
