import { invoke } from '@tauri-apps/api/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from './i18n.ts';
import * as s from './state.ts';
import { web } from './web.ts';

/** Programy agentów: wersje, aktualizacje i ponowne sprawdzanie kont. */
export function useClis({ latest, setAccounts }: {
  latest: React.RefObject<s.State | undefined>;
  setAccounts: React.Dispatch<React.SetStateAction<s.Accounts>>;
}) {
  // nowsze wersje programów agentów: sprawdzane przy starcie i na żądanie w ustawieniach
  const [clis, setClis] = useState<s.Cli[]>();
  const cliScan = useRef(0);
  const checkClis = useCallback(async () => {
    const scan = ++cliScan.current;
    const versions = await invoke<s.Cli[]>('cli_versions');
    if (scan === cliScan.current) setClis(versions);
  }, []);
  useEffect(() => {
    if (web) return;
    const check = () => void checkClis().catch((error) => console.error(error));
    check();
    const timer = setInterval(check, 3_600_000);
    return () => clearInterval(timer);
  }, [checkClis]);
  // po instalacji albo logowaniu na stronie „Agenci”
  const recheckAgent = useCallback(async (tool: s.Tool) => {
    const account = await invoke<s.Account>('account', { tool });
    setAccounts((a) => {
      const next = { ...a, [tool]: account };
      localStorage.setItem('accounts', JSON.stringify(next));
      return next;
    });
    await checkClis();
  }, [checkClis]);
  const installing = useRef<Partial<Record<s.Tool, s.CliUpdate>>>({});
  // wszystkie trwające aktualizacje i te z nich, które czekają na wspólny folder npm
  const [updating, setUpdating] = useState<s.Tool[]>([]);
  const [waiting, setWaiting] = useState<s.Tool[]>([]);
  const [install] = useState(() => s.oneByOne<s.Tool, void>((all, queued) => (setUpdating(all), setWaiting(queued))));
  const pendingStarts = useRef(new Set<number>());
  const updateCli = (tool: s.Tool) =>
    install(tool, async () => {
      if (latest.current && s.localBusy(latest.current, tool)) throw t('An agent is using this model. Update when it finishes.', 'Agent używa teraz tego modelu. Zaktualizuj, gdy skończy.', 'Un agente está usando este modelo. Actualiza cuando termine.');
      const finished = invoke<s.Cli>('cli_update', { tool }).then((done) => {
        // Skan rozpoczęty przed instalacją może jeszcze zwrócić starą wersję.
        cliScan.current++;
        setClis((list) => list?.map((c) => (c.tool === tool ? done : c)));
        // nowsza wersja może mieć nowe modele
        invoke<s.Account>('account', { tool }).then((account) => setAccounts((a) => ({ ...a, [tool]: account })));
      }).finally(() => delete installing.current[tool]);
      installing.current[tool] = { tool, finished };
      return finished;
    }, clis?.find((c) => c.tool === tool)?.npm ?? true);

  return { clis, checkClis, recheckAgent, updating, waiting, updateCli, installing, pendingStarts };
}

export type Clis = ReturnType<typeof useClis>;
