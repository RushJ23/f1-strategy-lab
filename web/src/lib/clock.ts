/** Playback clock for race time. Lives outside React so the canvas can read it every frame. */
export class PlaybackClock {
  time = 0;
  duration = 0;
  speed = 10;
  playing = false;
  private listeners = new Set<() => void>();
  private raf = 0;
  private last = 0;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  private frame = (now: number): void => {
    // Cap the step so a background tab does not jump the race forward on return.
    const dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    this.time = Math.min(this.time + dt * this.speed, this.duration);
    if (this.time >= this.duration) this.playing = false;
    this.emit();
    if (this.playing) this.raf = requestAnimationFrame(this.frame);
  };

  play(): void {
    if (this.playing || this.duration <= 0) return;
    if (this.time >= this.duration) this.time = 0;
    this.playing = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    this.emit();
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.emit();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(time: number): void {
    this.time = Math.min(Math.max(time, 0), this.duration);
    this.emit();
  }

  setSpeed(speed: number): void {
    this.speed = speed;
    this.emit();
  }

  /** Extend or shrink the playable range without restarting. */
  setDuration(duration: number): void {
    this.duration = duration;
    if (this.time > duration) this.time = duration;
    this.emit();
  }

  reset(duration: number): void {
    this.pause();
    this.duration = duration;
    this.time = 0;
    this.emit();
  }
}
