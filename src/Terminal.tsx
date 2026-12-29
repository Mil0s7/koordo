// Kanał „terminal”: co wypisuje serwer projektu. Stan, adres i wyłącznik są w panelu po prawej.
import { invoke } from '@tauri-apps/api/core';
import { useLayoutEffect, useRef } from 'react';
import { splitLinks } from './links.ts';
import { Web } from './Chat.tsx';
import { t } from './i18n.ts';
import type { Server } from './state.ts';

/** Serwer, którego logi są w Koordo; program konsolowy ma własne okno. */
export const logged = (servers: Server[], folder: string) => servers.find((x) => x.folder === folder && x.kind !== 'console' && (x.running || x.log));

export const serverState = (server: Server): [light: string, status: string] =>
  server.ready ? ['on', t('running', 'działa', 'en marcha')]
    : server.installing ? ['busy', t('installing packages…', 'instaluję paczki…', 'instalando paquetes…')]
    : server.running ? ['busy', server.kind !== 'site' ? t('compiling…', 'kompiluje…', 'compilando…') : t('starting…', 'startuje…', 'arrancando…')]
    : ['off', server.kind !== 'site' ? t('closed', 'zamknięta', 'cerrada') : t('did not start', 'nie wstała', 'no arrancó')];

export function Terminal({ title, server }: { title: React.ReactNode; server: Server }) {
  const out = useRef<HTMLPreElement>(null);
  // nowe wiersze przewijają widok tylko wtedy, gdy nie czytasz wcześniejszych
  const bottom = useRef(true);
  useLayoutEffect(() => {
    if (bottom.current) out.current!.scrollTop = out.current!.scrollHeight;
  }, [server.log]);
  return (
    <main className="terminal">
      <div className="header">{title}</div>
      <pre ref={out} tabIndex={0} onScroll={({ currentTarget: el }) => (bottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40)}>
        {/* co drugi kawałek to adres; otwiera go przeglądarka, nie okno Koordo */}
        {splitLinks(server.log).map((part, i) => i % 2 ? (
          <a key={i} href={part} title={part} onClick={(e) => (e.preventDefault(), void invoke('open_url', { url: part }).catch((error) => alert(String(error))))}>{part}</a>
        ) : part)}
      </pre>
    </main>
  );
}
