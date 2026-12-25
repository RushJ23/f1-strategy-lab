// Landing gallery of famous strategy calls and the "how it works" sheet.

import { useEffect, useRef, type ReactNode } from "react";
import { GALLERY, galleryResult } from "../lib/gallery";

const REPORT_URL = "https://github.com/RushJ23/f1-strategy-lab/blob/main/docs/M0_REPORT.md";
const pct = (x: number) => `${x > 0 && x < 0.01 ? "<1" : Math.round(100 * x)}%`;
const signed = (x: number) => `${x < 0 ? "\u2212" : "+"}${Math.abs(x).toFixed(1)} s`;

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement;
    box.current?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key !== "Tab" || !box.current) return;
      // keep focus inside the sheet
      const items = [...box.current.querySelectorAll<HTMLElement>("button, a[href]")];
      const first = items[0];
      const last = items[items.length - 1];
      const inside = box.current.contains(document.activeElement) && document.activeElement !== box.current;
      if (e.shiftKey ? !inside || document.activeElement === first : !inside || document.activeElement === last) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className={`modal${wide ? " modal-wide" : ""}`} ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" onClick={onClose}>×</button>
        </header>
        {children}
      </div>
    </div>
  );
}

export function Gallery({ onOpen, onClose }: { onOpen: (link: string) => void; onClose: () => void }) {
  return (
    <Modal title="Famous what-ifs" onClose={onClose} wide>
      <p className="modal-lead">
        Real strategy calls, re-run the other way. Each card opens the race with the alternative loaded and plays the ghost car
        against the real one. Numbers are from 1,000 simulated races per strategy.
      </p>
      <div className="gallery" data-testid="gallery">
        {GALLERY.map((card) => {
          const r = galleryResult(card.id);
          const shift = r ? r.meanPosWhatIf - r.meanPosActual : 0;
          const tone = !r || Math.abs(shift) < 0.15 ? "even" : shift < 0 ? "good" : "bad";
          return (
            <button key={card.id} className="card" data-testid={`card-${card.id}`} onClick={() => onOpen(card.link)}>
              <span className="card-race">{card.race}</span>
              <strong>{card.title}</strong>
              <p>{card.story}</p>
              <dl>
                <dt>The call</dt>
                <dd>{card.call}</dd>
                <dt>What if</dt>
                <dd>{card.counterfactual}</dd>
              </dl>
              {r && (
                <div className={`card-answer card-${tone}`}>
                  <div><span>Expected finish</span><b>P{r.meanPosActual.toFixed(1)} → P{r.meanPosWhatIf.toFixed(1)}</b></div>
                  <div><span>Gains / loses places</span><b>{pct(r.pGain)} / {pct(r.pLose)}</b></div>
                  <div><span>Race time</span><b>{r.timeDelta === null ? "n/a" : signed(r.timeDelta)}</b></div>
                </div>
              )}
              <span className="card-go">Watch the ghost →</span>
            </button>
          );
        })}
      </div>
      <p className="modal-foot">Or close this and build your own: pick a race and a driver, edit the stops, run the simulation.</p>
    </Modal>
  );
}

export function About({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="How it works, and how accurate it is" onClose={onClose}>
      <ol className="about-steps">
        <li><b>Real data.</b> Lap times, pit stops, tyres and safety cars for each race come from OpenF1 and Jolpica-F1.</li>
        <li><b>A model per race.</b> Tyre degradation per compound, fuel effect, each driver's pace, pit-lane loss, how hard it is to pass and follow, all fitted from that race's laps.</li>
        <li><b>A race simulator.</b> All cars run lap by lap and interact: traffic, overtakes, pit stops, safety-car queues. It runs in your browser; nothing is sent anywhere.</li>
        <li><b>Monte Carlo.</b> Each what-if is simulated 1,000 times with the real strategy and 1,000 times with yours, using the same random numbers, so the difference is the strategy.</li>
        <li><b>The ghost car.</b> The real car's lap times plus what the strategy change did in the median run. It matches the real car until the strategies diverge.</li>
      </ol>
      <h3>Validation</h3>
      <p>Replaying 10 dry 2023-2024 races with the real strategies and safety cars, and comparing with the real results:</p>
      <table className="about-table">
        <thead><tr><th /><th>Finishing position error (median)</th><th>Rank correlation</th><th>Gap to winner error (top 10)</th></tr></thead>
        <tbody>
          <tr><td>Simulator</td><td>1 place</td><td>0.97</td><td>4.3 s</td></tr>
          <tr><td>Guess: finish = grid</td><td>2 places</td><td>0.79</td><td /></tr>
        </tbody>
      </table>
      <p>
        78% of finishers land within one place of their real result. With the model fitted on the first half of each race only, the
        numbers are 1 place, 0.91 and 10.2 s.
      </p>
      <h3>What it cannot tell you</h3>
      <p>
        Only one driver's strategy changes; rivals do not react. Small predicted gains are inside the model's error, so read the
        distributions, not single numbers. <a href={REPORT_URL} target="_blank" rel="noreferrer">Full validation report</a>
      </p>
    </Modal>
  );
}
