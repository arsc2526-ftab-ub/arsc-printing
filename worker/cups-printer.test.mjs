import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CupsPrinterAdapter } from './cups-printer.mjs';

test('CUPS maps supported print settings and persists a replayable receipt', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arsc-cups-'));
  const pdf = path.join(dir, 'test.pdf');
  const jobId = crypto.randomUUID();
  fs.writeFileSync(pdf, '%PDF-1.4\nfixture');
  let called = 0;
  const adapter = new CupsPrinterAdapter({ queue: 'ARSC_L3210', printerKey: 'epson-l3210', receiptsDir: path.join(dir, 'receipts'),
    run: async (_cmd, args) => { called++; assert.ok(args.includes('-d')); assert.ok(args.includes('ARSC-' + jobId)); assert.ok(args.includes('number-up=2')); assert.ok(args.includes('Ink=MONO')); return { stdout: 'request id is ARSC_L3210-42 (1 file(s))\n' }; } });
  try {
    const first = await adapter.submitJob({ jobId, filePath: pdf, options: { copies: 2, paperSize: 'A4', colorMode: 'bw', layout: '2-up', scaleMode: 'fit', orientation: 'landscape' } });
    const replay = await adapter.submitJob({ jobId, filePath: pdf });
    assert.equal(first.backendJobId, 'ARSC_L3210-42');
    assert.equal(adapter.hasReceipt(jobId), true);
    assert.equal(replay.idempotentReplay, true);
    assert.equal(called, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CUPS adapter rejects F4 unless the queue explicitly advertises a mapping', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arsc-cups-'));
  const pdf = path.join(dir, 'test.pdf');
  fs.writeFileSync(pdf, '%PDF-1.4\nfixture');
  const adapter = new CupsPrinterAdapter({ queue: 'ARSC_L3210', receiptsDir: path.join(dir, 'receipts') });
  try {
    assert.throws(() => adapter.buildArgs({ jobId: crypto.randomUUID(), filePath: pdf, options: { paperSize: 'F4' } }), /Unsupported paper size/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CUPS adapter rejects unsupported settings before submitting', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arsc-cups-'));
  const pdf = path.join(dir, 'test.pdf');
  fs.writeFileSync(pdf, '%PDF-1.4\nfixture');
  let called = false;
  const adapter = new CupsPrinterAdapter({ queue: 'BROTHER_DCP_T220', receiptsDir: path.join(dir, 'receipts'), run: async () => { called = true; return { stdout: '' }; } });
  try {
    await assert.rejects(adapter.submitJob({ jobId: crypto.randomUUID(), filePath: pdf, options: { scaleMode: 'fill' } }), /does not support fill/);
    assert.equal(called, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CUPS completion requires completed IPP state and rejects canceled jobs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arsc-cups-'));
  const states = ['processing', 'completed', 'canceled'];
  const adapter = new CupsPrinterAdapter({
    queue: 'ARSC_L3210',
    receiptsDir: dir,
    run: async (cmd, args) => {
      assert.equal(cmd, 'ipptool');
      if (args.some(arg => arg === 'ipp://localhost/printers/ARSC_L3210')) {
        return { stdout: '  printer-state-reasons (keyword) = none\n' };
      }
      assert.ok(args.includes('ipp://localhost/jobs/42'));
      return { stdout: '  job-state (enum) = ' + states.shift() + '\n' };
    }
  });
  try {
    await adapter.waitForCompletion('ARSC_L3210-42', { intervalMs: 1 });
    await assert.rejects(adapter.waitForCompletion('ARSC_L3210-42'), /requires operator review/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CUPS reports PAPER_OUT when printer IPP state says media is empty', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arsc-cups-'));
  const adapter = new CupsPrinterAdapter({
    queue: 'ARSC_L3210',
    receiptsDir: dir,
    run: async (_cmd, args) => {
      if (args.includes('ipp://localhost/printers/ARSC_L3210')) {
        return { stdout: '  printer-state-reasons (keyword) = media-empty-error\n' };
      }
      return { stdout: '  job-state (enum) = processing\n' };
    }
  });
  try {
    await assert.rejects(adapter.waitForCompletion('ARSC_L3210-42', { intervalMs: 1 }), /PAPER_OUT/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
