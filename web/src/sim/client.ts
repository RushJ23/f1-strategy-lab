import type { Race } from "../types";
import type { WhatIfRequest, WhatIfResult } from "./whatif";
import type { WorkerReply, WorkerRequest } from "./worker";

/** Thrown into the promise of a run that was replaced or cancelled. */
export class Cancelled extends Error {}

/** One what-if at a time in a Web Worker; starting a new run abandons the one in flight. */
export class SimClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private abort: (() => void) | null = null;

  run(race: Race, request: WhatIfRequest, onProgress?: (fraction: number) => void): Promise<WhatIfResult> {
    this.cancel();
    // new URL(..., import.meta.url) lets Vite bundle the worker and resolve it under any base path.
    const worker = (this.worker ??= new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }));
    const id = this.nextId++;
    return new Promise<WhatIfResult>((resolve, reject) => {
      const finish = () => {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        this.abort = null;
      };
      const onMessage = (e: MessageEvent<WorkerReply>) => {
        if (e.data.id !== id) return;
        if (e.data.type === "progress") return onProgress?.(e.data.done / e.data.total);
        finish();
        if (e.data.type === "done") resolve(e.data.result);
        else reject(new Error(e.data.message));
      };
      const onError = (e: ErrorEvent) => {
        finish();
        this.dispose();
        reject(new Error(e.message || "The simulator worker failed to start"));
      };
      this.abort = () => {
        finish();
        this.dispose(); // a busy worker cannot be interrupted, only replaced
        reject(new Cancelled());
      };
      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);
      worker.postMessage({ id, race, request } satisfies WorkerRequest);
    });
  }

  cancel(): void {
    this.abort?.();
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}
