import { useEffect, useRef, useState, type ReactNode } from 'react';
import { draw } from './diagram.ts';
import { t } from './i18n.ts';
import { theme } from './theme.ts';

/** Diagram Mermaid z bloku kodu; kliknięcie powiększa. `children` to sam kod: widać go podczas rysowania i przy błędnej składni. */
export function Diagram({ source, children }: { source: string; children: ReactNode }) {
  const [src, setSrc] = useState('');
  const [colors, setColors] = useState(theme);
  const full = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const read = () => setColors(theme());
    window.addEventListener('theme', read);
    return () => window.removeEventListener('theme', read);
  }, []);
  useEffect(() => {
    let stale = false;
    // agent może jeszcze dopisywać ten blok
    const timer = setTimeout(() => void draw(source, colors).then((url) => !stale && setSrc(url), () => !stale && setSrc('')), 200);
    return () => ((stale = true), clearTimeout(timer));
  }, [source, colors]);
  if (!src) return children;
  const image = <img src={src} alt={t('Diagram', 'Diagram', 'Diagrama')} onError={() => setSrc('')} />;
  return (
    <>
      <button className="shot diagram" title={t('Enlarge', 'Powiększ', 'Ampliar')} onClick={() => full.current!.showModal()}>{image}</button>
      <dialog className="full diagram" ref={full} onClick={() => full.current!.close()}>{image}</dialog>
    </>
  );
}
