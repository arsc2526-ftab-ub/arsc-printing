import { setTimeout as delay } from 'node:timers/promises';
import { resolve } from 'node:path';
import { PrintWorker, nextPollDelayMs } from './main.mjs';
import { CupsPrinterAdapter } from './cups-printer.mjs';

process.umask(0o077);
const required = name => {
  const value = process.env[name];
  if (!value) throw new Error('Missing ' + name);
  return value;
};
const origin = name => {
  const value = new URL(required(name));
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(value.hostname);
  if ((value.protocol !== 'https:' && !(loopback && value.protocol === 'http:')) ||
      value.username || value.password || value.pathname !== '/' || value.search || value.hash) {
    throw new Error('Invalid origin in ' + name);
  }
  return value.origin;
};
const workerId = required('ARSC_WORKER_ID');
const workerSecret = required('ARSC_WORKER_SECRET');
if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(workerId) ||
    !/^[a-f0-9]{64}$/i.test(workerSecret)) throw new Error('Invalid worker credentials');
const printerKey = required('PRINTER_KEY');
if (!['epson-l3210', 'brother-dcp-t220'].includes(printerKey)) throw new Error('Invalid physical printer key');
const storageOrigin = origin('ARSC_WORKER_STORAGE_ORIGIN');
const signedStorageOrigin = process.env.ARSC_WORKER_SIGNED_STORAGE_ORIGIN
  ? origin('ARSC_WORKER_SIGNED_STORAGE_ORIGIN')
  : storageOrigin;
const dir = resolve(required('ARSC_WORKER_DATA_DIR'));
const isBrother = printerKey === 'brother-dcp-t220';
const printer = new CupsPrinterAdapter({
  printerKey,
  queue: required('CUPS_QUEUE'),
  receiptsDir: resolve(dir, 'receipts'),
  mediaOptions: { A4: isBrother ? required('CUPS_MEDIA_A4') : process.env.CUPS_MEDIA_A4 || 'PageSize=A4',
    ...(process.env.CUPS_MEDIA_F4 ? { F4: process.env.CUPS_MEDIA_F4 } : {}) },
  colorOptions: {
    bw: isBrother ? required('CUPS_COLOR_BW') : process.env.CUPS_COLOR_BW || 'Ink=MONO',
    color: isBrother ? required('CUPS_COLOR_COLOR') : process.env.CUPS_COLOR_COLOR || 'Ink=COLOR'
  }
});
const worker = new PrintWorker({
  workerId, workerSecret, printerKey, printer,
  apiBaseUrl: origin('ARSC_WORKER_API_ORIGIN'), allowedOrigins: [storageOrigin], storageOrigin, signedStorageOrigin,
  stateDir: resolve(dir, 'state'), tempDir: resolve(dir, 'temp'),
  onLog: entry => console.log(JSON.stringify(entry))
});
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopping = true; });
if (!worker.state.acquireLock(workerId)) throw new Error('Worker already active');
try {
  let pendingRecovery = (await worker.recoverOnStartup()).some(r => r.action === 'deferred_network');
  let consecutiveFailures = 0;
  do {
    try {
      if (pendingRecovery) {
        pendingRecovery = (await worker.recoverOnStartup()).some(r => r.action === 'deferred_network');
      }
      const job = pendingRecovery ? null : await worker.claimJob();
      consecutiveFailures = 0;
      if (job) {
        const result = await worker.processJob(job);
        if (process.argv.includes('--once') && !result.success) process.exitCode = 1;
      } else if (process.argv.includes('--once')) {
        process.exitCode = 2;
      }
    } catch (error) {
      if ([401, 403].includes(error.status) || process.argv.includes('--once')) throw error;
      consecutiveFailures++;
      const waitMs = nextPollDelayMs(consecutiveFailures);
      worker.log('warn', `Claim failed (attempt ${consecutiveFailures}), backing off ${waitMs}ms`);
    }
    if (process.argv.includes('--once') || stopping) break;
    await delay(nextPollDelayMs(consecutiveFailures));
  } while (!stopping);
} finally {
  worker.stopHeartbeat();
  worker.state.releaseLock();
}