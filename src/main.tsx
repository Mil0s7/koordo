import './web.ts';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { Card } from './Notices.tsx';
import './styles.css';
import './graphite.css';
import { applyTheme } from './theme.ts';

applyTheme();

// okienko w rogu ekranu to ten sam program; Rust mówi mu, co pokazać
const card = (window as { __CARD__?: Parameters<typeof Card>[0] }).__CARD__;
createRoot(document.getElementById('root')!).render(card ? <Card {...card} /> : <App />);
