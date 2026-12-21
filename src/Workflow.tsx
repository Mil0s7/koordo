// Zakładka „Przepływ pracy”: płótno (kropki, przesuwanie, powiększanie) z drogą zadania w tym zespole.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { t } from './i18n.ts';
import { Mark } from './Mark.tsx';
import * as s from './state.ts';
import claude from './logos/claude.svg';
import openai from './logos/openai.svg';
import opencode from './logos/opencode.svg';
import agy from './logos/agy.svg';
import qwen from './logos/qwen.svg';
import cursor from './logos/cursor.svg';
import ollama from './logos/ollama.png';
import llamacpp from './logos/llamacpp.png';

const LOGOS: Record<s.Tool, string> = { claude, codex: openai, opencode, agy, qwen, cursor, ollama, llamacpp };

const W = 120;
const H = W;
const ROW_GAP = H + 32;
const ICON_SIZE = 36;
const ICON_X = (W - ICON_SIZE) / 2;
const MARGIN = 24;

export function Workflow({ config, host }: { config: s.Config; host?: s.Host }) {
  const [sentry, setSentry] = useState(false);
  useEffect(() => void invoke('sentry', { folder: config.folder }).then((found) => setSentry(!!found), () => {}), [config.folder]);
  const [gitlab, setGitlab] = useState(false);
  useEffect(() => void invoke('gitlab', { folder: config.folder }).then((found) => setGitlab(!!found), () => {}), [config.folder]);
  const { nodes, edges } = s.workflow(config, host, sentry, gitlab);
  const [showReturns, setShowReturns] = useState(false);
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const from = useRef<{ x: number; y: number }>(undefined);
  // proporcje pola rysunku: schemat dopasowuje się do okna, a nie do kwadratu
  const canvas = useRef<SVGSVGElement>(null);
  const [aspect, setAspect] = useState(1);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const read = () => el.clientWidth && el.clientHeight && setAspect(el.clientWidth / el.clientHeight);
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const rows = [...new Set(nodes.map((n) => n.y))];
  const split = Math.ceil(rows.length / 2);
  // odstęp zależy od szerokości obu kolumn osobno: w drugiej zwykle stoi po jednej karcie, więc nie ma sensu rozstawiać ich pod najszerszy rząd pierwszej
  const extent = (column: number) => Math.max(...nodes.filter((n) => (rows.indexOf(n.y) < split ? 0 : 1) === column).map((n) => Math.abs(n.x)), 0);
  const columnGap = extent(0) + extent(1) + W + 120;
  // Pierwsza kolumna biegnie w dół, druga wraca w górę.
  const placed = nodes.map((node) => {
    const row = rows.indexOf(node.y);
    const column = row < split ? 0 : 1;
    return {
      ...node,
      column,
      x: node.x + column * columnGap,
      y: (column === 0 ? row : 2 * split - 1 - row) * ROW_GAP,
    };
  });
  const at = new Map(placed.map((n) => [n.id, n]));
  const left = Math.min(...placed.map((n) => n.x)) - W / 2;
  const right = Math.max(...placed.map((n) => n.x)) + W / 2;
  const tracks = { left: 0, middle: 0, right: 0 };
  const lines = edges.map((e) => {
    const a = at.get(e.from)!;
    const b = at.get(e.to)!;
    if (!e.back) {
      if (a.column !== b.column) {
        const x1 = a.x + W / 2;
        const x2 = b.x - W / 2;
        const y = a.y + H / 2;
        return { ...e, d: `M${x1} ${y}H${x2}`, x: (x1 + x2) / 2, y: y - 10, anchor: 'middle' as const };
      }
      const [y1, y2] = a.y < b.y ? [a.y + H, b.y] : [a.y, b.y + H];
      const mid = (y1 + y2) / 2;
      return { ...e, d: `M${a.x} ${y1}C${a.x} ${mid} ${b.x} ${mid} ${b.x} ${y2}`, x: (a.x + b.x) / 2 + 8, y: mid + 4, anchor: 'start' as const };
    }
    const track = a.column !== b.column ? 'middle' : a.column === 0 ? 'left' : 'right';
    const index = tracks[track]++;
    const lane = track === 'middle' ? columnGap / 2 + 28 * (index - 1)
      : track === 'left' ? left - 28 - 22 * index : right + 28 + 22 * index;
    const x1 = a.x + Math.sign(lane - a.x) * W / 2;
    const x2 = b.x + Math.sign(lane - b.x) * W / 2;
    const y1 = a.y + H - 12;
    const y2 = b.y + 12 + 9 * index;
    const labelX = track === 'middle' ? columnGap / 2 : track === 'left' ? left - 10 : right + 10;
    const anchor: 'middle' | 'end' | 'start' = track === 'middle' ? 'middle' : track === 'left' ? 'end' : 'start';
    const labelY = track === 'middle' ? y1 + 16 : y1 - 9;
    return { ...e, d: `M${x1} ${y1}H${lane}V${y2}H${x2}`, x: labelX, y: labelY, anchor };
  });
  const minX = left - (tracks.left ? 150 : 20);
  const maxX = right + (tracks.right ? 150 : 20);
  const height = Math.max(...placed.map((n) => n.y)) + H;
  // najmniejszy prostokąt o proporcjach pola rysunku, który mieści cały schemat z marginesem
  const [contentW, contentH] = [maxX - minX + 2 * MARGIN, height + 2 * MARGIN];
  const [boxW, boxH] = contentW / contentH > aspect ? [contentW, contentW / aspect] : [contentH * aspect, contentH];
  const box = [(minX + maxX - boxW) / 2, (height - boxH) / 2, boxW, boxH];
  const visibleLines = showReturns ? lines : lines.filter((line) => !line.back);

  return (
    <div className="workflow-canvas">
      {edges.some((edge) => edge.back) && (
        <label className="workflow-returns">
          <input type="checkbox" checked={showReturns} onChange={(e) => setShowReturns(e.currentTarget.checked)} />
          {t('Show return paths', 'Pokaż ścieżki powrotu', 'Mostrar rutas de retorno')}
        </label>
      )}
      <svg
        ref={canvas}
        className="flow"
        viewBox={box.join(' ')}
        onPointerDown={(e) => ((from.current = { x: e.clientX, y: e.clientY }), e.currentTarget.setPointerCapture(e.pointerId))}
        onPointerUp={() => (from.current = undefined)}
        onPointerMove={(e) => {
          const last = from.current;
          if (!last) return;
          // piksele ekranu na jednostki rysunku
          const unit = Math.max(box[2] / e.currentTarget.clientWidth, box[3] / e.currentTarget.clientHeight);
          const [dx, dy] = [(e.clientX - last.x) * unit, (e.clientY - last.y) * unit];
          from.current = { x: e.clientX, y: e.clientY };
          setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
        }}
        onWheel={(e) => {
          const step = e.deltaY < 0 ? 1.1 : 1 / 1.1;
          setView((v) => {
            const k = Math.min(3, Math.max(0.5, v.k * step));
            const [cx, cy] = [box[0] + box[2] / 2, box[1] + box[3] / 2];
            return { k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k };
          });
        }}
        onDoubleClick={() => setView({ x: 0, y: 0, k: 1 })}
      >
        <defs>
          <pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse" patternTransform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            <circle cx="1" cy="1" r="1" />
          </pattern>
          <marker id="tip" className="flow-tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0 0L8 4L0 8z" />
          </marker>
          <marker id="return-tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0 0L8 4L0 8z" />
          </marker>
        </defs>
        <rect className="grid" x={box[0] - 2000} y={box[1] - 2000} width={box[2] + 4000} height={box[3] + 4000} fill="url(#dots)" />
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {visibleLines.map((l, i) => (
            <path key={i} className={l.back ? 'edge return-edge' : 'edge main-edge'} d={l.d} markerEnd={l.back ? 'url(#return-tip)' : 'url(#tip)'} />
          ))}
          {placed.map((n) => {
            const textY = n.tool || n.service ? 56 : 0;
            return (
              <g key={n.id} transform={`translate(${n.x - W / 2} ${n.y})`}>
                <title>{`${n.title} — ${n.sub}`}</title>
                <rect className="node" width={W} height={H} rx="10" />
                {n.tool && <>
                  <rect className={`tool-bg ${n.tool}`} x={ICON_X} y="14" width={ICON_SIZE} height={ICON_SIZE} rx="8" />
                  <image href={LOGOS[n.tool]} x={ICON_X + 3} y="17" width={ICON_SIZE - 6} height={ICON_SIZE - 6} />
                  {n.color && <circle className="role-dot" cx={ICON_X + ICON_SIZE - 3} cy="47" r="4.5" fill={n.color} />}
                </>}
                {n.service && (
                  <foreignObject x={ICON_X} y="14" width={ICON_SIZE} height={ICON_SIZE}>
                    <Mark service={n.service} />
                  </foreignObject>
                )}
                <foreignObject x="8" y={textY} width={W - 16} height={H - textY - (textY ? 8 : 0)}>
                  <div className={textY ? 'flow-node-text with-logo' : 'flow-node-text'}>
                    <strong>{n.title}</strong>
                    <small>{n.sub}</small>
                  </div>
                </foreignObject>
              </g>
            );
          })}
          {/* napisy na końcu, żeby linie ich nie przecinały */}
          {visibleLines.map((l, i) => l.label && (
            <text key={i} className="label" x={l.x} y={l.y} textAnchor={l.anchor}>
              {l.label}
            </text>
          ))}
        </g>
      </svg>
    </div>
  );
}
