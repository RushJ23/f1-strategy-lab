import { useEffect, useRef } from "react";
import type { PlaybackClock } from "../lib/clock";
import { inkOn } from "../lib/format";
import { progressAt } from "../lib/timing";
import { pointAt, type Path } from "../lib/track";
import { activeNeutralisation, place, type Car, type RaceView } from "../lib/view";
import type { Point } from "../types";

interface Props {
  view: RaceView;
  clock: PlaybackClock;
  selected: string | null;
  ghost: Car | null;
  showLabels: boolean;
  onSelect: (code: string) => void;
}

const PAD = 44;
const PAD_TOP = 72; // room for the lap counter overlay
const TRAIL = 0.014; // lap fraction
const NEUTRAL_COLORS = { SC: "#ffd23f", VSC: "#ffb347", RED: "#ff4d5a" } as const;

interface Fit {
  scale: number;
  ox: number;
  oy: number;
}

function tracePath(ctx: CanvasRenderingContext2D, path: Path, fit: Fit): void {
  ctx.beginPath();
  path.pts.forEach(([x, y], i) => {
    const px = fit.ox + x * fit.scale;
    const py = fit.oy + y * fit.scale;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  if (path.closed) ctx.closePath();
}

/** Short line across the track at a lap fraction. */
function crossLine(ctx: CanvasRenderingContext2D, path: Path, fit: Fit, frac: number, half: number): Point {
  const a = pointAt(path, frac - 0.002);
  const b = pointAt(path, frac + 0.002);
  const p = pointAt(path, frac);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const nx = -(b[1] - a[1]) / len;
  const ny = (b[0] - a[0]) / len;
  const px = fit.ox + p[0] * fit.scale;
  const py = fit.oy + p[1] * fit.scale;
  ctx.beginPath();
  ctx.moveTo(px - nx * half, py - ny * half);
  ctx.lineTo(px + nx * half, py + ny * half);
  ctx.stroke();
  return [px + nx * (half + 12), py + ny * (half + 12)];
}

export function TrackMap({ view, clock, selected, ghost, showLabels, onSelect }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Latest props for the draw loop, which is set up once per race.
  const live = useRef({ selected, ghost, showLabels, onSelect });
  live.current = { selected, ghost, showLabels, onSelect };
  const redraw = useRef<() => void>(() => {});

  useEffect(() => {
    const wrap = wrapRef.current!;
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    const backdrop = document.createElement("canvas");
    const { track } = view;
    let fit: Fit = { scale: 1, ox: 0, oy: 0 };
    let width = 0;
    let height = 0;
    let dpr = 1;
    let centre: Point = [0, 0];
    let hits: { code: string; x: number; y: number }[] = [];

    const drawBackdrop = () => {
      const b = backdrop.getContext("2d")!;
      b.setTransform(dpr, 0, 0, dpr, 0, 0);
      b.clearRect(0, 0, width, height);
      b.lineJoin = "round";
      b.lineCap = "round";
      if (track.pitLane) {
        tracePath(b, track.pitLane, fit);
        b.strokeStyle = "#2a3140";
        b.lineWidth = 5;
        b.stroke();
        b.strokeStyle = "#11141b";
        b.lineWidth = 2.5;
        b.stroke();
      }
      tracePath(b, track.outline, fit);
      b.shadowColor = "rgba(0,0,0,0.6)";
      b.shadowBlur = 18;
      b.strokeStyle = "#465064";
      b.lineWidth = 13;
      b.stroke();
      b.shadowBlur = 0;
      b.strokeStyle = "#1b2029";
      b.lineWidth = 9.5;
      b.stroke();

      b.font = "700 10px ui-sans-serif, system-ui, sans-serif";
      b.textAlign = "center";
      b.textBaseline = "middle";
      view.race.track.sector_marks.forEach((mark, i) => {
        b.strokeStyle = i === 0 ? "#ffffff" : "#8a93a6";
        b.lineWidth = i === 0 ? 3 : 2;
        const [lx, ly] = crossLine(b, track.outline, fit, mark, i === 0 ? 10 : 8);
        b.fillStyle = i === 0 ? "#e8ebf2" : "#6c7589";
        b.fillText(i === 0 ? "S/F" : `S${i + 1}`, lx, ly);
      });
      if (view.race.track.sector_marks.length === 0) {
        b.strokeStyle = "#ffffff";
        b.lineWidth = 3;
        crossLine(b, track.outline, fit, 0, 10);
      }
    };

    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      width = Math.max(rect.width, 50);
      height = Math.max(rect.height, 50);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      for (const c of [canvas, backdrop]) {
        c.width = Math.round(width * dpr);
        c.height = Math.round(height * dpr);
      }
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const scale = Math.min((width - PAD * 2) / track.width, (height - PAD - PAD_TOP) / track.height);
      fit = { scale, ox: (width - track.width * scale) / 2, oy: PAD_TOP + (height - PAD - PAD_TOP - track.height * scale) / 2 };
      centre = [fit.ox + (track.width * scale) / 2, fit.oy + (track.height * scale) / 2];
      drawBackdrop();
      draw();
    };

    const toPx = (p: Point): Point => [fit.ox + p[0] * fit.scale, fit.oy + p[1] * fit.scale];

    const strokeLap = (from: number, to: number, steps: number) => {
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const [x, y] = toPx(pointAt(track.outline, from + ((to - from) * i) / steps));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };

    const label = (text: string, x: number, y: number, color: string, alpha = 1) => {
      const dx = x - centre[0];
      const dy = y - centre[1];
      const len = Math.hypot(dx, dy) || 1;
      const lx = x + (dx / len) * 19;
      const ly = y + (dy / len) * 15;
      ctx.font = "700 10px ui-sans-serif, system-ui, sans-serif";
      const w = ctx.measureText(text).width + 8;
      ctx.globalAlpha = alpha * 0.85;
      ctx.fillStyle = "#0b0d12";
      ctx.beginPath();
      ctx.roundRect(lx - w / 2, ly - 7, w, 14, 4);
      ctx.fill();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, lx, ly + 0.5);
      ctx.globalAlpha = 1;
    };

    function draw() {
      const { selected: sel, ghost: ghostNow, showLabels: labels } = live.current;
      const t = clock.time;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(backdrop, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      const neutral = activeNeutralisation(view, t);
      if (neutral) {
        tracePath(ctx, track.outline, fit);
        ctx.strokeStyle = NEUTRAL_COLORS[neutral.type];
        ctx.globalAlpha = 0.35 + 0.15 * Math.sin(performance.now() / 300);
        ctx.lineWidth = 2;
        if (neutral.type === "VSC") ctx.setLineDash([10, 8]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }

      hits = [];
      const selCar = sel ? view.byCode.get(sel)?.car ?? null : null;
      const drawn: { car: Car; x: number; y: number; inPit: boolean; lapFrac: number }[] = [];
      for (const car of view.cars) {
        const p = place(view, car, t);
        if (!p) continue;
        const [x, y] = toPx(p.point);
        drawn.push({ car, x, y, inPit: p.inPit, lapFrac: p.lapFrac });
        hits.push({ code: car.code, x, y });
      }

      // Trails first, so no car is hidden behind another car's tail.
      for (const d of drawn) {
        if (d.inPit) continue;
        const isSel = d.car === selCar;
        ctx.strokeStyle = d.car.color;
        ctx.lineWidth = isSel ? 5 : 3.5;
        for (let i = 0; i < 4; i++) {
          ctx.globalAlpha = (isSel ? 0.55 : 0.32) * ((i + 1) / 4) * (sel && !isSel ? 0.6 : 1);
          strokeLap(d.lapFrac - TRAIL * (1 - i / 4), d.lapFrac - TRAIL * (1 - (i + 1) / 4), 3);
        }
      }
      ctx.globalAlpha = 1;

      const ghostPlace = ghostNow && selCar ? place(view, ghostNow, t) : null;
      const selDrawn = drawn.find((d) => d.car === selCar);
      // Line along the track between the real car and its ghost: the gap, made visible.
      if (ghostPlace && selDrawn && !ghostPlace.inPit && !selDrawn.inPit && ghostNow && selCar) {
        const diff = progressAt(ghostNow.trace, t) - progressAt(selCar.trace, t);
        if (Math.abs(diff) > 0.0005 && Math.abs(diff) < 0.45) {
          ctx.strokeStyle = selCar.color;
          ctx.globalAlpha = 0.5;
          ctx.lineWidth = 2;
          ctx.setLineDash([2, 5]);
          strokeLap(selDrawn.lapFrac, selDrawn.lapFrac + diff, Math.max(8, Math.ceil(Math.abs(diff) * 300)));
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
        }
      }

      for (const d of drawn) {
        if (d.car === selCar) continue;
        const dim = sel ? 0.8 : 1;
        ctx.globalAlpha = dim;
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.inPit ? 4.5 : 6, 0, Math.PI * 2);
        ctx.fillStyle = d.car.color;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "#0b0d12";
        ctx.stroke();
        if (d.car.secondary) {
          ctx.beginPath();
          ctx.arc(d.x, d.y, 2.2, 0, Math.PI * 2);
          ctx.fillStyle = "#0b0d12";
          ctx.fill();
        }
        if (labels) label(d.car.code, d.x, d.y, "#c9cfdb", dim);
      }
      ctx.globalAlpha = 1;

      if (ghostPlace && ghostNow) {
        const [gx, gy] = toPx(ghostPlace.point);
        ctx.beginPath();
        ctx.arc(gx, gy, 10, 0, Math.PI * 2);
        ctx.fillStyle = ghostNow.color;
        ctx.globalAlpha = 0.3;
        ctx.fill();
        ctx.globalAlpha = 0.95;
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 2;
        ctx.strokeStyle = ghostNow.color;
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        label("GHOST", gx, gy - 4, ghostNow.color, 0.95);
      }

      if (selDrawn) {
        const { x, y, car } = selDrawn;
        ctx.shadowColor = car.color;
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.arc(x, y, 8.5, 0, Math.PI * 2);
        ctx.fillStyle = car.color;
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
        ctx.font = "800 7px ui-sans-serif, system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = inkOn(car.color);
        ctx.fillText(selDrawn.inPit ? "PIT" : "", x, y);
        label(car.code, x, y + 5, "#ffffff");
      }

      for (const d of drawn) {
        if (!d.inPit || d.car === selCar) continue;
        ctx.beginPath();
        ctx.arc(d.x, d.y, 8, 0, Math.PI * 2);
        ctx.strokeStyle = "#ffffff";
        ctx.globalAlpha = 0.7;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }

    redraw.current = draw;
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);
    resize();
    const unsubscribe = clock.subscribe(draw);
    // Keep the SC pulse alive while paused.
    const idle = window.setInterval(() => !clock.playing && draw(), 120);

    const onClick = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      let best: { code: string; d: number } | null = null;
      for (const h of hits) {
        const d = Math.hypot(h.x - x, h.y - y);
        if (d < 18 && (!best || d < best.d)) best = { code: h.code, d };
      }
      if (best) live.current.onSelect(best.code);
    };
    canvas.addEventListener("click", onClick);
    return () => {
      observer.disconnect();
      unsubscribe();
      window.clearInterval(idle);
      canvas.removeEventListener("click", onClick);
    };
  }, [view, clock]);

  useEffect(() => redraw.current(), [selected, ghost, showLabels]);

  return (
    <div className="map-canvas" ref={wrapRef}>
      <canvas ref={canvasRef} aria-label={`Track map of the ${view.race.name}`} />
    </div>
  );
}
