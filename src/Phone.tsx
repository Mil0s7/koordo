import { invoke } from '@tauri-apps/api/core';
import { useEffect } from 'react';
import { t } from './i18n.ts';

export type Lan = { url: string; qr: string; fingerprint: string };

/** Karta telefonu przy pasku projektów: praca zdalna w tej samej sieci albo przez konto. */
export function Phone({ phone, setPhone, lan, lanError, toggleLan, openAccount }: {
  phone: number;
  setPhone: (bottom: undefined) => void;
  lan?: Lan;
  lanError: string;
  toggleLan: () => void;
  openAccount: () => void;
}) {
  // karta telefonu zamyka się kliknięciem obok i klawiszem Escape
  useEffect(() => {
    const close = (e: Event) => !(e instanceof MouseEvent && (e.target as Element).closest('.pop, .phone')) && setPhone(undefined);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setPhone(undefined);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', key);
    };
  }, []);

  return (
    <div className="pop" style={{ '--below': `${phone}px` } as React.CSSProperties}>
      <strong>{t('How do you want to work remotely?', 'W jaki sposób chcesz pracować zdalnie?', '¿Cómo quieres trabajar a distancia?')}</strong>
      <section>
        <button onClick={toggleLan}>
          <svg viewBox="0 0 24 24">
            <path d="M5 12.55a11 11 0 0 1 14.08 0M1.42 9a16 16 0 0 1 21.16 0M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01" />
          </svg>
          {lan ? t('Turn off local access', 'Wyłącz dostęp lokalny', 'Desactivar el acceso local') : t('Locally', 'Lokalnie', 'En local')}
        </button>
        {lan ? (
          <>
            <img className="qr" src={`data:image/svg+xml,${encodeURIComponent(lan.qr)}`} alt={t('QR code with the address for your phone', 'Kod QR z adresem dla telefonu', 'Código QR con la dirección para tu teléfono')} />
            <button className="address" title={t('Open in the browser', 'Otwórz w przeglądarce', 'Abrir en el navegador')} onClick={() => invoke('lan_open')}>{lan.url}</button>
            <p>{t('HTTPS uses a new self-signed certificate each session. Compare the entire SHA-256 fingerprint on your phone before connecting. If you cannot verify it, stop. Keep the link private. It allows chat and agent tasks.', 'HTTPS używa nowego certyfikatu własnego w każdej sesji. Przed połączeniem porównaj na telefonie cały odcisk SHA-256. Jeśli nie możesz go sprawdzić, przerwij. Chroń link. Daje dostęp do czatu i zlecania zadań.', 'HTTPS usa un certificado autofirmado por sesión. Compara toda la huella SHA-256 en el teléfono antes de conectarte. Si no puedes verificarla, detente. Protege el enlace. Permite chatear y encargar tareas.')}</p>
            <code className="address">{lan.fingerprint}</code>
          </>
        ) : (
          <p>{lanError || t('From a phone on the same Wi-Fi', 'Z telefonu w tej samej sieci Wi-Fi', 'Desde un teléfono en la misma Wi-Fi')}</p>
        )}
      </section>
      <section>
        <button onClick={() => { setPhone(undefined); openAccount(); }}>
          <svg viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="10" />
            <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
          </svg>
          {t('Online', 'Online', 'En línea')}
        </button>
        <p>{t('From anywhere, with your account', 'Z dowolnego miejsca, przez Twoje konto', 'Desde cualquier lugar, con tu cuenta')}</p>
      </section>
    </div>
  );
}
