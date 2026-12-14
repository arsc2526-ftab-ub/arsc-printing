export interface WorkerRow {
  id: string
  printer_key: string
  enabled: boolean
}

export interface PrintJobQueueRow {
  target_worker_id: string
  status: string
  created_at?: string | null
}

export interface WorkerEventRow {
  worker_id: string | null
  created_at?: string | null
}

export interface WorkerQueueStatus {
  id: string
  printerKey: string
  enabled: boolean
  readyJobsCount: number
  inProgressJobsCount: number
  needsReconciliationCount: number
  oldestReadyAt: string | null
  lastActivityAt: string | null
}

export interface QueueSummaryTotals {
  readyJobsCount: number
  inProgressJobsCount: number
  needsReconciliationCount: number
  oldestReadyAt: string | null
  lastActivityAt: string | null
}

function minIso(a: string | null, b: string | null | undefined): string | null {
  if (!b || !Number.isFinite(Date.parse(b))) return a
  if (!a) return b
  return Date.parse(b) < Date.parse(a) ? b : a
}

function maxIso(a: string | null, b: string | null | undefined): string | null {
  if (!b || !Number.isFinite(Date.parse(b))) return a
  if (!a) return b
  return Date.parse(b) > Date.parse(a) ? b : a
}

export function summarizeWorkerQueue(
  workers: WorkerRow[],
  jobs: PrintJobQueueRow[],
  events: WorkerEventRow[],
): { items: WorkerQueueStatus[]; summary: QueueSummaryTotals } {
  const byWorker = new Map<string, WorkerQueueStatus>()
  for (const w of workers) {
    byWorker.set(w.id, {
      id: w.id,
      printerKey: w.printer_key,
      enabled: w.enabled,
      readyJobsCount: 0,
      inProgressJobsCount: 0,
      needsReconciliationCount: 0,
      oldestReadyAt: null,
      lastActivityAt: null,
    })
  }

  const summary: QueueSummaryTotals = {
    readyJobsCount: 0,
    inProgressJobsCount: 0,
    needsReconciliationCount: 0,
    oldestReadyAt: null,
    lastActivityAt: null,
  }

  for (const job of jobs) {
    const entry = byWorker.get(job.target_worker_id)
    if (job.status === 'ready') {
      summary.readyJobsCount++
      summary.oldestReadyAt = minIso(summary.oldestReadyAt, job.created_at)
      if (entry) {
        entry.readyJobsCount++
        entry.oldestReadyAt = minIso(entry.oldestReadyAt, job.created_at)
      }
    } else if (job.status === 'claimed' || job.status === 'submitted') {
      summary.inProgressJobsCount++
      if (entry) entry.inProgressJobsCount++
    } else if (job.status === 'needs_reconciliation') {
      summary.needsReconciliationCount++
      if (entry) entry.needsReconciliationCount++
    }
  }

  for (const ev of events) {
    if (!ev.worker_id) continue
    summary.lastActivityAt = maxIso(summary.lastActivityAt, ev.created_at)
    const entry = byWorker.get(ev.worker_id)
    if (entry) {
      entry.lastActivityAt = maxIso(entry.lastActivityAt, ev.created_at)
    }
  }

  return {
    items: workers.map(w => byWorker.get(w.id)!),
    summary,
  }
}

export interface PublicQueueOrderRow {
  estimated_time: number | null
  revision: number
  print_jobs: Array<{
    revision: number
    status: string
    created_at?: string | null
  }>
}

export function summarizePublicQueue(orders: PublicQueueOrderRow[]) {
  let count = 0
  let estimatedTime = 0
  let readyJobsCount = 0
  let inProgressJobsCount = 0
  let oldestReadyAt: string | null = null

  for (const order of orders) {
    const activeJob = order.print_jobs.find(job => job.revision === order.revision)
    if (!activeJob) continue
    count++
    estimatedTime += Math.max(0, Number(order.estimated_time) || 0)
    if (activeJob.status === 'ready') {
      readyJobsCount++
      oldestReadyAt = minIso(oldestReadyAt, activeJob.created_at)
    } else if (activeJob.status === 'claimed' || activeJob.status === 'submitted') {
      inProgressJobsCount++
    }
  }

  return {
    count,
    estimatedTime,
    readyJobsCount,
    inProgressJobsCount,
    oldestReadyAt,
  }
}