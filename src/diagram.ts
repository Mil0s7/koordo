// Rysowanie Mermaid. Biblioteka jest duża, więc wczytuje się dopiero przy pierwszym diagramie.
import type { Theme } from './theme.ts';

/** Diagram jako adres obrazka: tekst pisze agent, a SVG w <img> nie uruchomi skryptu ani nie sięgnie do sieci. */
export async function draw(source: string, theme: Theme): Promise<string> {
  const { default: mermaid } = await import('mermaid');
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: theme === 'light' ? 'default' : 'dark' });
  const { svg } = await mermaid.render('diagram', source);
  // <img> z width="100%" nie ma własnego rozmiaru, więc bierzemy go z viewBox
  const [, width, height] = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/.exec(svg) ?? [];
  const sized = width ? svg.replace(/<svg[^>]*>/, (tag) => tag.replace(/ (?:width|height)="[^"]*"/g, '').replace('<svg', `<svg width="${width}" height="${height}"`)) : svg;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sized)}`;
}
