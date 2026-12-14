import { setTimeout as delay } from 'node:timers/promises';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';

const execFileAsync = promisify(execFile);
const QUEUE_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;
export const MIN_COMPLETION_TIMEOUT_MS = 300000;
export const MAX_COMPLETION_TIMEOUT_MS = 1800000;

export function computeCompletionTimeoutMs(options = {}) {
  const copies = Number.isInteger(options?.copies) && options.copies > 0 ? options.copies : 1;
  const pages = Number.isInteger(options?.pages) && options.pages > 0 ? options.pages : 10;
  const numberUp = { '1-up': 1, '2-up': 2, '4-up': 4 }[options?.layout] || 1;
  const sheets = Math.ceil(pages / numberUp) * copies;
  const perSheetMs = options?.colorMode === 'color' ? 15000 : 8000;
  const computed = sheets * perSheetMs + 120000;
  return Math.min(MAX_COMPLETION_TIMEOUT_MS, Math.max(MIN_COMPLETION_TIMEOUT_MS, computed));
}

/** CUPS adapter. A durable local receipt is the idempotency boundary; after a
 * crash before receipt persistence the worker must reconcile, never resubmit. */
export class CupsPrinterAdapter {
  constructor({ printerKey, queue, receiptsDir, mediaOptions = { A4: 'PageSize=A4' }, colorOptions = { bw: 'Ink=MONO', color: 'Ink=COLOR' }, command = 'lp', run = execFileAsync } = {}) {
    this.printerKey = printerKey || queue;
    this.queue = queue || printerKey;
    if (!QUEUE_PATTERN.test(this.queue || '')) throw new Error('Invalid CUPS queue name');
    this.receiptsDir = receiptsDir || path.join(process.cwd(), 'worker-receipts');
    this.mediaOptions = mediaOptions;
    this.colorOptions = colorOptions;
    this.command = command;
    this.run = run;
    fs.mkdirSync(this.receiptsDir, { recursive: true, mode: 0o700 });
  }

  receiptPath(jobId) {
    if (!/^[0-9a-f-]{36}$/i.test(jobId)) throw new Error('Invalid job ID');
    return path.join(this.receiptsDir, `receipt-${jobId}.json`);
  }

  hasReceipt(jobId) {
    return fs.existsSync(this.receiptPath(jobId));
  }

  getReceipt(jobId) {
    const file = this.receiptPath(jobId);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  }

  buildArgs({ jobId, filePath, options = {} }) {
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) throw new Error('Print document is unavailable');
    const copies = options.copies ?? 1;
    if (!Number.isInteger(copies) || copies < 1 || copies > 100) throw new Error('Unsupported copies value');
    const paper = options.paperSize ?? 'A4';
    const media = this.mediaOptions[paper];
    if (!media) throw new Error('Unsupported paper size');
    const color = options.colorMode ?? 'bw';
    const colorOption = this.colorOptions[color];
    if (!colorOption) throw new Error('Unsupported color mode');
    const layout = options.layout ?? '1-up';
    const numberUp = { '1-up': 1, '2-up': 2, '4-up': 4 }[layout];
    if (!numberUp) throw new Error('Unsupported page layout');
    const scale = options.scaleMode ?? 'fit';
    if (!['fit', '100'].includes(scale)) throw new Error('CUPS adapter does not support fill scaling yet');
    const orientation = options.orientation ?? 'portrait';
    if (!['portrait', 'landscape'].includes(orientation)) throw new Error('Unsupported page orientation');

    for (const value of [media, colorOption]) {
      if (!/^[A-Za-z][A-Za-z0-9_-]*=[A-Za-z0-9_.-]+$/.test(value)) throw new Error('Invalid configured CUPS option');
    }
    const args = ['-d', this.queue, '-t', `ARSC-${jobId}`, '-n', String(copies), '-o', media,
      '-o', colorOption, '-o', `number-up=${numberUp}`,
      '-o', `orientation-requested=${orientation === 'landscape' ? 4 : 3}`];
    if (scale === 'fit') args.push('-o', 'fit-to-page');
    args.push('--', filePath);
    return args;
  }

  async waitForCompletion(backendJobId, { timeoutMs, intervalMs = 2000, options } = {}) {
    const prefix = this.queue + '-';
    const jobNumber = backendJobId.startsWith(prefix) ? backendJobId.slice(prefix.length) : '';
    if (!/^[1-9][0-9]*$/.test(jobNumber)) throw new Error('Invalid CUPS receipt');
    const effectiveTimeoutMs = timeoutMs ?? computeCompletionTimeoutMs(options);
    const deadline = Date.now() + effectiveTimeoutMs;
    do {
      const result = await this.run('ipptool', ['-tv', 'ipp://localhost/jobs/' + jobNumber,
        '/usr/share/cups/ipptool/get-job-attributes.test'], { timeout: 5000, windowsHide: true });
      const state = String(result.stdout).match(/^\s*job-state \(enum\) = ([a-z-]+)\s*$/m)?.[1];
      if (state === 'completed') return;
      const printer = await this.run('ipptool', ['-tv', `ipp://localhost/printers/${this.queue}`,
        '/usr/share/cups/ipptool/get-printer-attributes.test'], { timeout: 5000, windowsHide: true });
      const reasons = String(printer.stdout).match(/^\s*printer-state-reasons[^=]*=\s*(.+)$/m)?.[1] || '';
      if (/\bmedia-empty(?:-error|-warning)?\b/.test(reasons)) {
        const error = new Error('PAPER_OUT: printer reports empty paper tray; check the sheet and job before retrying');
        error.code = 'PAPER_OUT';
        throw error;
      }
      if (!['pending', 'pending-held', 'processing'].includes(state)) {
        throw new Error('CUPS job requires operator review');
      }
      await delay(intervalMs);
    } while (Date.now() < deadline);
    throw new Error('CUPS did not report completion before the timeout');
  }

  async submitJob({ jobId, filePath, options = {} }) {
    const existing = this.getReceipt(jobId);
    if (existing) return { ...existing, idempotentReplay: true };
    const bytes = fs.readFileSync(filePath);
    if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('Print document is not a PDF');
    const fileHash = crypto.createHash('sha256').update(bytes).digest('hex');
    const { args, ...result } = await this.run(this.command, this.buildArgs({ jobId, filePath, options }), { timeout: 30000, windowsHide: true });
    const match = String(result.stdout || '').match(/request id is\s+([^\s]+)/i);
    if (!match) throw new Error('CUPS accepted command without returning a job ID');
    const receipt = { jobId, backendJobId: match[1], printerKey: this.printerKey, fileHash,
      fileSizeBytes: bytes.length, options, status: 'accepted', createdAt: Date.now() };
    const target = this.receiptPath(jobId);
    const temp = `${target}.${crypto.randomUUID()}.tmp`;
    const fd = fs.openSync(temp, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(receipt));
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(temp, target);
    return receipt;
  }
}