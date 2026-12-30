/**
 * Calls back every `ms` milliseconds until the function it returns is called. Browsers slow the timers of
 * hidden tabs, down to one call a minute, but not those of workers.
 */
export function every(ms: number, callback: () => void): () => void {
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${ms})`], { type: "text/javascript" }));
    const worker = new Worker(url);
    worker.onmessage = callback;
    return () => {
      worker.terminate();
      URL.revokeObjectURL(url);
    };
  } catch {
    const timer = setInterval(callback, ms);
    return () => clearInterval(timer);
  }
}
