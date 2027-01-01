import './web.ts';
import { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { t } from './i18n.ts';
import { Card } from './Notices.tsx';
import { reportWindow, startReports } from './reports.ts';
import { web } from './web.ts';
import './styles.css';
import { applyTheme } from './theme.ts';

applyTheme();

/** Błąd w rysowaniu okna zostawiałby pusty ekran bez słowa wyjaśnienia. */
class Crash extends Component<{ children: ReactNode }, { error?: string }> {
  state: { error?: string } = {};
  static getDerivedStateFromError(error: unknown) {
    return { error: String(error) };
  }
  componentDidCatch(error: unknown) {
    if (!web) reportWindow(error);
  }
  render() {
    if (this.state.error === undefined) return this.props.children;
    return (
      <div className="crash" role="alert">
        <b>{t('Koordo stopped showing this window', 'Okno Koordo przestało działać', 'La ventana de Koordo dejó de funcionar')}</b>
        <p>{t('Your files are safe on disk. Load the window again; interrupted agents can be resumed in the chat.', 'Pliki projektu są bezpieczne na dysku. Wczytaj okno ponownie; przerwanych agentów wznowisz w czacie.', 'Tus archivos están a salvo en el disco. Vuelve a cargar la ventana; podrás reanudar los agentes interrumpidos en el chat.')}</p>
        <small>{this.state.error}</small>
        <button className="action" onClick={() => location.reload()}>{t('Load again', 'Wczytaj ponownie', 'Cargar de nuevo')}</button>
      </div>
    );
  }
}

// okienko w rogu ekranu to ten sam program; Rust mówi mu, co pokazać
const card = (window as { __CARD__?: Parameters<typeof Card>[0] }).__CARD__;
if (!web && !card) startReports();
createRoot(document.getElementById('root')!).render(card ? <Card {...card} /> : <Crash><App /></Crash>);
