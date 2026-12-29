// Powiadomienia w oknie: projekt czeka na Ciebie albo skończył pracę.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect, useRef, useState } from 'react';
import { chime, notifyOn, soundOn } from './alerts.ts';
import { Face } from './Face.tsx';
import { t } from './i18n.ts';
import logo from './logos/logo.png';
import { fullName, look, type Project } from './state.ts';
import { web } from './web.ts';

type Kind = 'wait' | 'done';
const DONE_MS = 8000;
const text = (kind: Kind) => (kind === 'wait' ? t('Waiting for you', 'Czeka na Ciebie', 'Te está esperando') : t('Work is finished', 'Praca skończona', 'El trabajo ha terminado'));

/** Dźwięk i karta w rogu ekranu; kartę Rust pokazuje tylko wtedy, gdy okno nie jest na wierzchu. */
export function alertUser(folder: string, title: string, kind: Kind, channel: string, body = text(kind)) {
  if (soundOn()) chime();
  if (!web) invoke('card_show', { card: { folder, kind, channel, title, body } }).catch(console.error);
}

type ViewProps = { folder: string; title: string; kind: Kind; body: string; open: () => void; close: () => void };

export function Notice({ folder, title, kind, body, open, close }: ViewProps) {
  return (
    <div className={`notice ${kind}`}>
      <button className="go" onClick={open}>
        <span className="face-box">
          <Face folder={folder} fallback={<img src={logo} alt="" />} />
        </span>
        <span>
          <b>{title}</b>
          <small>{body}</small>
        </span>
      </button>
      <button className="x" aria-label={t('Close', 'Zamknij', 'Cerrar')} onClick={close}>
        ×
      </button>
      {kind === 'done' && <i style={{ animationDuration: `${DONE_MS}ms` }} />}
    </div>
  );
}

/** Zawartość osobnego okienka w rogu ekranu. */
export function Card({ folder, title, kind, channel, body }: { folder: string; title: string; kind: Kind; channel: string; body: string }) {
  const close = () => void invoke('card_close');
  useEffect(() => {
    const timer = setTimeout(close, DONE_MS);
    return () => clearTimeout(timer);
  }, []);
  return <Notice folder={folder} title={title} kind={kind} body={body} close={close} open={() => void invoke('card_open', { folder, channel })} />;
}

export function Notices({ projects, open, finished }: { projects: Project[]; open: (folder: string, channel: string) => void; finished: (folder: string) => void }) {
  const [list, setList] = useState<{ folder: string; title: string; kind: Kind }[]>([]);
  const seen = useRef(new Map<string, ReturnType<typeof look>>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const drop = (folder: string, kind?: Kind) => setList((all) => all.filter((n) => n.folder !== folder || (kind && n.kind !== kind)));
  const add = (p: Project, kind: Kind, channel: string) => {
    const { folder } = p.config;
    const title = fullName(p);
    if (!notifyOn()) return;
    setList((all) => [...all.filter((n) => n.folder !== folder), { folder, title, kind }].slice(-3));
    alertUser(folder, title, kind, channel);
  };
  const later = (folder: string, ms: number, run: () => void) => {
    clearTimeout(timers.current.get(folder));
    timers.current.set(folder, setTimeout(run, ms));
  };

  useEffect(() => {
    for (const p of projects) {
      const { folder } = p.config;
      const before = seen.current.get(folder);
      const now = look(p);
      seen.current.set(folder, now);
      // pierwszy odczyt po starcie to stan zastany, nie nowość
      if (!before) continue;
      if (!now.waiting) drop(folder, 'wait');
      if (now.busy) {
        clearTimeout(timers.current.get(folder));
        drop(folder, 'done');
      }
      if (now.waiting > before.waiting) {
        clearTimeout(timers.current.get(folder));
        add(p, 'wait', p.asking || p.unproven ? 'general' : 'decisions');
      } else if (before.busy && !now.busy && !now.waiting) {
        // chwila zwłoki: między jednym zleceniem a następnym zespół bywa przez moment bezczynny
        later(folder, 2000, () => {
          finished(folder);
          add(p, 'done', 'general');
          later(folder, DONE_MS, () => drop(folder, 'done'));
        });
      }
    }
  }, [projects]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  // kliknięta karta w rogu ekranu prowadzi tam, gdzie baner
  const go = useRef(open);
  go.current = open;
  useEffect(() => {
    if (web) return;
    const off = listen<[string, string]>('card-open', ({ payload: [folder, channel] }) => (go.current(folder, channel), drop(folder)));
    return () => void off.then((stop) => stop());
  }, []);

  // okno nieaktywne: powiadamia karta w rogu ekranu, a baner czeka na powrót, żeby nie było dwóch naraz
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (web) return;
    const main = getCurrentWindow();
    const focus = (on: boolean) => {
      setAway(!on);
      if (on) void invoke('card_close');
    };
    main.isFocused().then(focus, console.error);
    const off = main.onFocusChanged(({ payload }) => focus(payload));
    return () => void off.then((stop) => stop());
  }, []);

  if (!list.length) return null;
  return (
    <div className="notices" role="status" style={{ visibility: away ? 'hidden' : undefined }}>
      {list.map(({ folder, title, kind }) => (
        <Notice
          key={folder}
          folder={folder}
          title={title}
          kind={kind}
          body={text(kind)}
          close={() => drop(folder)}
          open={() => {
            const p = projects.find((x) => x.config.folder === folder);
            if (p) open(folder, kind === 'wait' && !p.asking && !p.unproven ? 'decisions' : 'general');
            drop(folder);
          }}
        />
      ))}
    </div>
  );
}
