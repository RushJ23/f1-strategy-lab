/// <reference lib="webworker" />
// Runs what-ifs off the main thread. Protocol: sim/client.ts.

import type { Race } from "../types";
import { runWhatIf, type WhatIfRequest, type WhatIfResult } from "./whatif";

export type WorkerRequest = { id: number; race: Race; request: WhatIfRequest };
export type WorkerReply =
  | { id: number; type: "progress"; done: number; total: number }
  | { id: number; type: "done"; result: WhatIfResult }
  | { id: number; type: "error"; message: string };

const post = (reply: WorkerReply) => (self as DedicatedWorkerGlobalScope).postMessage(reply);

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { id, race, request } = e.data;
  try {
    const result = runWhatIf(race, request, (done, total) => post({ id, type: "progress", done, total }));
    post({ id, type: "done", result });
  } catch (err) {
    post({ id, type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
