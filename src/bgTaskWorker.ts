/**
 * Worker thread of the Background Tasks page: the first scan reads every transcript, which would stall the extension
 * host. Its own thread rather than the search worker, so a long first scan never delays a search.
 */
import { parentPort, workerData } from 'worker_threads';
import { BgTaskScanner, ScanPaths } from './bgTaskScan';
import { pidAlive } from './liveState';
import { takeSnapshot } from './procInfo';

// The real process list is what lets the scan tell a reused PID, or a process that started after the task, from the owner.
const scanner = new BgTaskScanner(workerData as ScanPaths, pidAlive, () => takeSnapshot());
let busy = false; // one scan at a time: two would read the same new bytes twice

/** Runs one scan and reports it. Never rejects: a failure is a message to the page. */
async function run(): Promise<void> {
  busy = true;
  try {
    const result = await scanner.scan((done, total) => parentPort?.postMessage({ type: 'progress', done, total }));
    parentPort?.postMessage({ type: 'result', ...result });
  } catch (e) {
    // The page shows this; without it the "Reading" line would stay forever.
    parentPort?.postMessage({ type: 'failed', message: (e as Error).message });
  } finally { busy = false; }
}

parentPort?.on('message', (m: { type?: string }) => {
  if (m?.type === 'scan' && !busy) { void run(); }
});
