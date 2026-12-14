import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { summarizePublicQueue, summarizeWorkerQueue } from '../src/lib/queue-summary'
import { expiryStatus, transition, adminActionSchema } from '../src/lib/print-jobs'
import { PrintWorker, nextPollDelayMs } from '../worker/main.mjs'
import { FakePrinterAdapter } from '../worker/fake-printer.mjs'

interface MockJob {
  id: string
  orderId: string
  revision: number
  status: 'ready' | 'claimed' | 'submitted' | 'backend_completed' | 'failed' | 'needs_reconciliation'
  target_worker_id: string
  printer_key: string
  version: number
  generation: number
  attempts: number
  submissionStartedAt: string | null
  backendJobId: string | null
  created_at: string
  documentSha256: string
  documentSize: number
}

interface MockOrder {
  id: string
  kind: 'member' | 'guest'
  status: 'queued' | 'approved' | 'delivered'
  revision: number
  estimated_time: number
}

async function makePdfBytes(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.addPage()
  return await doc.save()
}

test('E2E offline secretariat -> online boot -> sequential print -> crash & reconciliation recovery', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arsc-offline-e2e-'))
  const stateDir = path.join(dir, 'state')
  const tempDir = path.join(dir, 'temp')
  const receiptsDir = path.join(dir, 'receipts')
  fs.mkdirSync(stateDir, { recursive: true })

  const workerId = crypto.randomUUID()
  const workerSecret = crypto.randomBytes(32).toString('hex')
  const printerKey = 'brother-dcp-t220'
  const pdfBytes = await makePdfBytes()
  const pdfSha256 = crypto.createHash('sha256').update(pdfBytes).digest('hex')
  const baseUrl = 'https://arsc-printing.internal'

  const orders: MockOrder[] = [
    { id: crypto.randomUUID(), kind: 'member', status: 'queued', revision: 1, estimated_time: 4 },
    { id: crypto.randomUUID(), kind: 'guest', status: 'approved', revision: 1, estimated_time: 6 },
  ]
  const jobs: MockJob[] = [
    {
      id: crypto.randomUUID(),
      orderId: orders[0].id,
      revision: 1,
      status: 'ready',
      target_worker_id: workerId,
      printer_key: printerKey,
      version: 0,
      generation: 0,
      attempts: 0,
      submissionStartedAt: null,
      backendJobId: null,
      created_at: '2026-12-14T01:00:00.000Z',
      documentSha256: pdfSha256,
      documentSize: pdfBytes.length,
    },
    {
      id: crypto.randomUUID(),
      orderId: orders[1].id,
      revision: 1,
      status: 'ready',
      target_worker_id: workerId,
      printer_key: printerKey,
      version: 0,
      generation: 0,
      attempts: 0,
      submissionStartedAt: null,
      backendJobId: null,
      created_at: '2026-12-14T01:05:00.000Z',
      documentSha256: pdfSha256,
      documentSize: pdfBytes.length,
    },
  ]
  const events: Array<{ worker_id: string | null; type: string; job_id: string; created_at: string }> = []
  let simulateApiOutage = false
  const expectedAuth = `Bearer ${workerId}.${workerSecret}`
  const originalFetch = globalThis.fetch

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url)
    const method = (init?.method || 'GET').toUpperCase()
    const headers = new Headers(init?.headers)

    if (simulateApiOutage) {
      return Response.json({ error: { code: 'LOCAL_BACKEND_UNAVAILABLE' } }, { status: 503 })
    }
    if (url.pathname === '/storage/doc.pdf') {
      return new Response(Buffer.from(pdfBytes), { status: 200, headers: { 'content-type': 'application/pdf' } })
    }
    if (headers.get('authorization') !== expectedAuth) {
      return Response.json({ error: { code: 'UNAUTHENTICATED' } }, { status: 401 })
    }

    const body = typeof init?.body === 'string' && init.body ? JSON.parse(init.body) : {}

    if (method === 'POST' && url.pathname === '/api/worker/claim') {
      const next = jobs.find(j => j.status === 'ready' && j.printer_key === body.printerKey)
      if (!next) return Response.json({ job: null }, { status: 200 })
      next.status = 'claimed'
      next.version++
      next.generation++
      next.attempts++
      const claimToken = crypto.createHmac('sha256', workerSecret).update(`${workerId}:${body.requestId}`).digest('hex')
      events.push({ worker_id: workerId, type: 'claim', job_id: next.id, created_at: new Date().toISOString() })
      return Response.json({
        job: {
          id: next.id,
          orderId: next.orderId,
          status: next.status,
          version: next.version,
          generation: next.generation,
          claimToken,
          leaseUntil: new Date(Date.now() + 60000).toISOString(),
          printerKey: next.printer_key,
          document: { sha256: next.documentSha256, size: next.documentSize },
          options: { copies: 1, paperSize: 'A4', colorMode: 'bw', layout: '1-up', scaleMode: 'fit', orientation: 'portrait' },
        },
      })
    }

    const docMatch = /^\/api\/worker\/jobs\/([^/]+)\/document$/.exec(url.pathname)
    if (method === 'GET' && docMatch) {
      const job = jobs.find(j => j.id === docMatch[1])
      if (!job) return new Response(null, { status: 404 })
      return Response.json({
        url: `${baseUrl}/storage/doc.pdf`,
        expiresIn: 60,
        sha256: job.documentSha256,
        size: job.documentSize,
      })
    }

    const evMatch = /^\/api\/worker\/jobs\/([^/]+)\/events$/.exec(url.pathname)
    if (method === 'POST' && evMatch) {
      const job = jobs.find(j => j.id === evMatch[1])
      if (!job) return new Response(null, { status: 404 })
      const nextStatus = transition(job.status, body.type, Boolean(job.submissionStartedAt))
      if (body.type === 'submission_started') job.submissionStartedAt = new Date().toISOString()
      if (body.backendJobId) job.backendJobId = body.backendJobId
      job.status = nextStatus
      job.version++
      events.push({ worker_id: workerId, type: body.type, job_id: job.id, created_at: new Date().toISOString() })
      return Response.json({
        job: { id: job.id, status: job.status, version: job.version, leaseUntil: new Date(Date.now() + 60000).toISOString() },
      })
    }

    return new Response(null, { status: 404 })
  }) as typeof fetch

  try {
    // PHASE A: Secretariat server is OFF -> member & guest orders stay cleanly in 'ready'
    const publicWhileOffline = summarizePublicQueue(
      orders.map(o => ({
        estimated_time: o.estimated_time,
        revision: o.revision,
        print_jobs: jobs.filter(j => j.orderId === o.id),
      })),
    )
    assert.equal(publicWhileOffline.count, 2)
    assert.equal(publicWhileOffline.readyJobsCount, 2)
    assert.equal(publicWhileOffline.inProgressJobsCount, 0)
    assert.equal(publicWhileOffline.oldestReadyAt, '2026-12-14T01:00:00.000Z')

    const adminWhileOffline = summarizeWorkerQueue(
      [{ id: workerId, printer_key: printerKey, enabled: true }],
      jobs,
      events,
    )
    assert.equal(adminWhileOffline.summary.readyJobsCount, 2)
    assert.equal(adminWhileOffline.summary.oldestReadyAt, '2026-12-14T01:00:00.000Z')
    assert.equal(adminWhileOffline.summary.lastActivityAt, null)
    assert.equal(adminWhileOffline.items[0].readyJobsCount, 2)

    // PHASE B: Secretariat server boots after hard power-off (stale worker.lock with dead PID)
    fs.writeFileSync(path.join(stateDir, 'worker.lock'), JSON.stringify({ workerId, pid: 999999, timestamp: Date.now() - 60000 }))
    const printer = new FakePrinterAdapter({ printerKey, receiptsDir })
    const worker = new PrintWorker({
      workerId, workerSecret, printerKey, printer,
      apiBaseUrl: baseUrl, allowedOrigins: [baseUrl], storageOrigin: baseUrl, signedStorageOrigin: baseUrl,
      stateDir, tempDir, maxTransportRetries: 1, requestTimeoutMs: 5000,
    })
    assert.equal(worker.state.acquireLock(workerId), true)
    assert.equal(worker.state.acquireLock(workerId), false)

    // Worker drains queued member + guest orders sequentially without duplication
    const claimed1 = await worker.claimJob()
    assert.equal(claimed1?.id, jobs[0].id)
    const res1 = await worker.processJob(claimed1)
    assert.equal(res1.status, 'backend_completed')

    const claimed2 = await worker.claimJob()
    assert.equal(claimed2?.id, jobs[1].id)
    const res2 = await worker.processJob(claimed2)
    assert.equal(res2.status, 'backend_completed')

    assert.equal(await worker.claimJob(), null)
    assert.equal(jobs[0].status, 'backend_completed')
    assert.equal(jobs[1].status, 'backend_completed')
    assert.equal(printer.hasReceipt(jobs[0].id), true)
    assert.equal(printer.hasReceipt(jobs[1].id), true)

    const adminAfterDrain = summarizeWorkerQueue(
      [{ id: workerId, printer_key: printerKey, enabled: true }],
      jobs,
      events,
    )
    assert.equal(adminAfterDrain.summary.readyJobsCount, 0)
    assert.notEqual(adminAfterDrain.summary.lastActivityAt, null)

    // PHASE C1: Mid-lease crash PRE-SUBMIT -> lease expires back to 'ready', worker restarts & prints cleanly
    const job3: MockJob = {
      id: crypto.randomUUID(),
      orderId: crypto.randomUUID(),
      revision: 1,
      status: 'ready',
      target_worker_id: workerId,
      printer_key: printerKey,
      version: 0,
      generation: 0,
      attempts: 0,
      submissionStartedAt: null,
      backendJobId: null,
      created_at: '2026-12-14T02:00:00.000Z',
      documentSha256: pdfSha256,
      documentSize: pdfBytes.length,
    }
    jobs.push(job3)
    const claimed3 = await worker.claimJob()
    worker.state.writeJournalAtomic(claimed3.id, {
      jobId: claimed3.id, stage: 'claimed', version: claimed3.version, generation: claimed3.generation, claimToken: claimed3.claimToken,
    })
    assert.equal(expiryStatus(job3.status, false, job3.attempts), 'ready')
    job3.status = 'ready'

    const preSubmitRecovery = await worker.recoverOnStartup()
    assert.deepEqual(preSubmitRecovery, [{ jobId: job3.id, action: 'discarded_claim' }])
    const reclaimed3 = await worker.claimJob()
    assert.equal(reclaimed3?.id, job3.id)
    const res3 = await worker.processJob(reclaimed3)
    assert.equal(res3.status, 'backend_completed')

    // PHASE C2: Mid-lease crash POST-SUBMIT + boot while network is still down -> deferred recovery -> needs_reconciliation -> admin reconcile
    const job4: MockJob = {
      id: crypto.randomUUID(),
      orderId: crypto.randomUUID(),
      revision: 1,
      status: 'ready',
      target_worker_id: workerId,
      printer_key: printerKey,
      version: 0,
      generation: 0,
      attempts: 0,
      submissionStartedAt: null,
      backendJobId: null,
      created_at: '2026-12-14T02:05:00.000Z',
      documentSha256: pdfSha256,
      documentSize: pdfBytes.length,
    }
    jobs.push(job4)
    const claimed4 = await worker.claimJob()
    await worker.sendEvent(claimed4, 'submission_started')
    const tmpPdf = path.join(dir, 'j4.pdf')
    fs.writeFileSync(tmpPdf, Buffer.from(pdfBytes))
    const receipt4 = await printer.submitJob({ jobId: claimed4.id, filePath: tmpPdf, options: claimed4.options })
    worker.state.writeJournalAtomic(claimed4.id, {
      jobId: claimed4.id, stage: 'submitted', version: claimed4.version, generation: claimed4.generation, claimToken: claimed4.claimToken, receipt: receipt4,
    })

    // Boot 1: API/network still unreachable -> recovery defers and preserves journal on disk
    simulateApiOutage = true
    const deferred = await worker.recoverOnStartup()
    assert.deepEqual(deferred, [{ jobId: job4.id, action: 'deferred_network' }])
    assert.equal(worker.state.listUnfinishedJournals().length, 1)

    // Backoff check during outage
    assert.equal(nextPollDelayMs(0), 2500)
    assert.equal(nextPollDelayMs(1), 5000)
    assert.equal(nextPollDelayMs(10), 30000)

    // Boot 2: Network returns -> recovery reports 'uncertain' (needs_reconciliation), never resubmits
    simulateApiOutage = false
    const reconciled = await worker.recoverOnStartup()
    assert.deepEqual(reconciled, [{ jobId: job4.id, action: 'reconciled' }])
    assert.equal(worker.state.listUnfinishedJournals().length, 0)
    assert.equal(job4.status, 'needs_reconciliation')

    const adminNeedsRecon = summarizeWorkerQueue(
      [{ id: workerId, printer_key: printerKey, enabled: true }],
      jobs,
      events,
    )
    assert.equal(adminNeedsRecon.summary.needsReconciliationCount, 1)

    // Admin validates reconcile payload & resolves needs_reconciliation -> backend_completed
    const reconPayload = adminActionSchema.safeParse({
      action: 'reconcile',
      expectedVersion: 1,
      resolution: 'backend_completed',
      reasonCode: 'OPERATOR_VERIFIED',
      backendJobId: receipt4.backendJobId,
    })
    assert.equal(reconPayload.success, true)
    job4.status = 'backend_completed'
    job4.backendJobId = receipt4.backendJobId

    const adminResolved = summarizeWorkerQueue(
      [{ id: workerId, printer_key: printerKey, enabled: true }],
      jobs,
      events,
    )
    assert.equal(adminResolved.summary.needsReconciliationCount, 0)

    worker.state.releaseLock()
  } finally {
    globalThis.fetch = originalFetch
    fs.rmSync(dir, { recursive: true, force: true })
  }
})