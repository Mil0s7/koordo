// Zakładka „Przepływ pracy”: płótno jak w Bocianie (kropki, przesuwanie, powiększanie) z drogą zadania w tym zespole.
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { t } from './i18n.ts';
import * as s from './state.ts';

const W = 210;
const H = 52;

export function Workflow({ config, host }: { config: s.Config; host?: s.Host }) {
  const [sentry, setSentry] = useState(false);
  useEffect(() => void invoke('sentry', { folder: config.folder }).then((found) => setSentry(!!found), () => {}), [config.folder]);
  const { nodes, edges } = s.workflow(config, host, sentry);
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const from = useRef<{ x: number; y: number }>(undefined);
  const at = new Map(nodes.map((n) => [n.id, n]));
  const left = Math.min(...nodes.map((n) => n.x)) - W / 2;
  // powroty idą osobnymi torami po lewej, raport po prawej
  let lanes = 0;
  const lines = edges.map((e) => {
    const a = at.get(e.from)!;
    const b = at.get(e.to)!;
    if (!e.back) {
      const [y1, y2] = [a.y + H, b.y];
      const mid = (y1 + y2) / 2;
      return { ...e, d: `M${a.x} ${y1}C${a.x} ${mid} ${b.x} ${mid} ${b.x} ${y2}`, tx: (a.x + b.x) / 2 + 8, ty: mid + 4 };
    }
    const side = e.back === 'left' ? -1 : 1;
    const lane = side < 0 ? left - 40 - 70 * lanes++ : Math.max(a.x, b.x) + W / 2 + 60;
    const [y1, y2] = [a.y + H / 2, b.y + H / 2];
    return { ...e, d: `M${a.x + (side * W) / 2} ${y1}H${lane}V${y2}H${b.x + (side * W) / 2}`, tx: lane, ty: (y1 + y2) / 2 };
  });
  const minX = Math.min(left, ...lines.map((l) => (l.back === 'left' ? l.tx - 70 : left)));
  const maxX = Math.max(...nodes.map((n) => n.x + W / 2), ...lines.map((l) => (l.back === 'right' ? l.tx + 40 : 0)));
  const height = Math.max(...nodes.map((n) => n.y)) + H;
  const box = [minX - 20, -20, maxX - minX + 40, height + 40];

  return (
    <svg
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
        <marker id="tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0L8 4L0 8z" />
        </marker>
      </defs>
      <rect className="grid" x={box[0] - 2000} y={box[1] - 2000} width={box[2] + 4000} height={box[3] + 4000} fill="url(#dots)" />
      <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
        {lines.map((l, i) => (
          <path key={i} className={l.back ? 'edge back' : 'edge'} d={l.d} markerEnd="url(#tip)" />
        ))}
        {nodes.map((n) => (
          <g key={n.id} transform={`translate(${n.x - W / 2} ${n.y})`}>
            <rect className="node" width={W} height={H} rx="10" />
            {n.color && <circle cx="16" cy="19" r="5" fill={n.color} />}
            <text x={n.color ? 29 : 14} y="23">
              {n.title}
            </text>
            <text className="sub" x="14" y="41">
              {n.sub}
            </text>
          </g>
        ))}
        {/* napisy na końcu, żeby linie ich nie przecinały */}
        {lines.map((l, i) => l.label && (
          <text key={i} className="label" x={l.tx} y={l.ty} textAnchor={l.back ? 'middle' : 'start'}>
            {l.label}
          </text>
        ))}
      </g>
    </svg>
  );
}
