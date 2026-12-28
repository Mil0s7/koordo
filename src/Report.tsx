// Zgłoszenie problemu: użytkownik widzi i poprawia cały tekst, a Koordo samo niczego nie wysyła.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { t } from './i18n.ts';
import { ReportSwitch } from './ReportConsent.tsx';
import { issueUrl, problemReport, type Project } from './state.ts';

export function Report({ project, version }: { project?: Project; version?: string }) {
  const [what, setWhat] = useState('');
  const [details, setDetails] = useState('');
  const [note, setNote] = useState('');
  // wersja przychodzi chwilę po otwarciu okna; później tekst należy do użytkownika
  useEffect(() => setDetails(problemReport(project, version ?? '?', navigator.userAgent)), [version]);
  const text = `${what.trim()}\n\n${details.trim()}`.trim();
  const copy = () => navigator.clipboard.writeText(text);
  const failed = (error: unknown) => setNote(String(error));
  return (
    <div className="report">
      <ReportSwitch />
      <p className="note">{t('Nothing on this form is sent by itself. Check the text, then copy it or open it on GitHub.', 'Ten formularz sam nic nie wysyła. Sprawdź tekst, a potem go skopiuj albo otwórz na GitHubie.', 'Este formulario no envía nada por sí solo. Revisa el texto y luego cópialo o ábrelo en GitHub.')}</p>
      <label>
        <b>{t('What happened?', 'Co się stało?', '¿Qué ha pasado?')}</b>
        <textarea rows={4} value={what} onChange={(e) => setWhat(e.target.value)} placeholder={t('What you did, what you expected and what you saw', 'Co robisz, co miało się stać i co widzisz', 'Qué hiciste, qué esperabas y qué viste')} />
      </label>
      <label>
        <b>{t('Added details', 'Dołączone informacje', 'Detalles añadidos')}</b>
        <small>{t('File paths, keys and e-mails are cut out, but look through it anyway. You can delete anything.', 'Ścieżki plików, klucze i maile są wycięte, ale i tak to przejrzyj. Możesz usunąć, co chcesz.', 'Las rutas, claves y correos se eliminan, pero revísalo igualmente. Puedes borrar lo que quieras.')}</small>
        <textarea rows={10} value={details} onChange={(e) => setDetails(e.target.value)} />
      </label>
      <div className="row">
        <small>{t('Reports on GitHub are public and need a GitHub account.', 'Zgłoszenia na GitHubie są publiczne i wymagają konta GitHub.', 'Los informes en GitHub son públicos y requieren una cuenta de GitHub.')}</small>
        <button className="act" disabled={!what.trim()} onClick={() => void copy().then(() => setNote(t('Copied.', 'Skopiowane.', 'Copiado.')), failed)}>
          {t('Copy', 'Kopiuj', 'Copiar')}
        </button>
        <button className="act primary" disabled={!what.trim()} onClick={() => void invoke('open_url', { url: issueUrl(what, text) }).catch(failed)}>
          {t('Open on GitHub', 'Otwórz na GitHubie', 'Abrir en GitHub')}
        </button>
      </div>
      {note && <p className="note" role="status">{note}</p>}
    </div>
  );
}
