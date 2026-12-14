'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { m3Transition } from '@/lib/motion';
import { createClient } from '@/lib/supabase/client';
import StatusBadge from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { M3ResponsiveDialog, m3Toast, CountUp } from '@/components/m3';
import { useAdminTab } from '@/components/shell/AdminShell';
import {
  ArrowClockwiseDuotone,
  FileTextDuotone,
  ImageDuotone,
  CheckCircleDuotone,
  XCircleDuotone,
  WarningCircleDuotone,
  MagnifyingGlassDuotone,
  PrinterDuotone,
  ReceiptDuotone,
  ArrowLeftDuotone,
  ArrowRightDuotone,
  CalendarBlankDuotone,
  ClockDuotone,
} from '@/components/icons';
import { COPY_PAGES, formatReceiptEvent } from '@/lib/copy';
import type { Order } from '@/types/order';
import type { AdminAction } from '@/types/print-job';

const IS_SIMULATION = process.env.NEXT_PUBLIC_ARSC_SIMULATION === 'true';
const COPY_SIMULATION_DISCLOSURE =
  'Mode simulasi: alur ini memakai printer uji. Tidak ada dokumen fisik yang dicetak.';

const formatCopy = (template: string, vars: Record<string, string | number>) => {
  let out = template;
  for (const [k, v] of Object.entries(vars)) {
    out = out.split(`{${k}}`).join(String(v));
  }
  return out;
};

interface WorkerItem {
  id: string;
  printerKey: string;
  enabled: boolean;
}

interface WorkerQueueSummary {
  readyJobsCount: number | null;
  needsReconciliationCount: number | null;
  oldestReadyAt: string | null;
  lastActivityAt: string | null;
}

type OrderWithMember = Order & { memberStatus?: string };

interface DailySummary {
  date: string;
  timeZone: string;
  orderCount: number;
  pages: number;
  revenueVerified: number;
}

interface ReceiptData {
  order: {
    id: string;
    pickupCode: string;
    customerName: string;
    status: string;
    paymentStatus: string;
    amountDue: number;
    pages: number;
    copies: number;
    createdAt: string;
    verifiedAt: string | null;
    approvedAt: string | null;
    deliveredAt: string | null;
  };
  jobs: Array<{
    id: string;
    revision: number;
    status: string;
    printerKey: string;
    workerId: string;
    backendJobId: string | null;
    backendInstanceId: string | null;
    lastErrorCode: string | null;
  }>;
  events: Array<{
    eventId: string;
    jobId: string;
    type: string;
    createdAt: string;
  }>;
}

type ConfirmModalState =
  | { type: 'verify'; order: Order }
  | { type: 'reject'; order: Order }
  | { type: 'approve'; order: Order }
  | { type: 'deliver'; order: Order }
  | { type: 'reprint'; order: Order }
  | { type: 'reconcile'; order: Order; backendJobId: string | null }
  | { type: 'cancel'; order: Order }
  | null;

const formatWib = (iso: string | null | undefined) => {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Jakarta',
  });
};

const formatWorkerOption = (w: WorkerItem) => {
  const last4 = w.id.slice(-4);
  if (!w.enabled) {
    return formatCopy(COPY_PAGES.admin.text028, { last4ofId: last4 });
  }
  if (w.printerKey.toLowerCase().includes('fake')) {
    return formatCopy(COPY_PAGES.admin.text026, { last4ofId: last4 });
  }
  return formatCopy(COPY_PAGES.admin.text027, { printerKey: w.printerKey });
};

export default function AdminDashboard() {
  const { activeTab, setActiveTab } = useAdminTab();
  const reduced = useReducedMotion() === true;

  const [orders, setOrders] = useState<OrderWithMember[]>([]);
  const [totalOrders, setTotalOrders] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [appliedFromDate, setAppliedFromDate] = useState('');
  const [appliedToDate, setAppliedToDate] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [summaryDate, setSummaryDate] = useState<string>(() => {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
  });
  const [summary, setSummary] = useState<DailySummary | null>(null);
  const [summaryError, setSummaryError] = useState(false);
  const [pollingWarning, setPollingWarning] = useState<string | null>(null);

  const [workers, setWorkers] = useState<WorkerItem[]>([]);
  const [workersLoading, setWorkersLoading] = useState(true);
  const [workerQueueSummary, setWorkerQueueSummary] = useState<WorkerQueueSummary>({
    readyJobsCount: null,
    needsReconciliationCount: null,
    oldestReadyAt: null,
    lastActivityAt: null,
  });
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>('');

  const [processingOrderId, setProcessingOrderId] = useState<string | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<ReceiptData | null>(null);
  const [loadingReceipt, setLoadingReceipt] = useState(false);
  const [showDeviceInfo, setShowDeviceInfo] = useState(false);

  const [confirmModal, setConfirmModal] = useState<ConfirmModalState>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [confirmChecked, setConfirmChecked] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const ordersLoadedRef = useRef(false);
  const summaryLoadedDateRef = useRef<string | null>(null);
  const supabase = createClient();

  const getAuthHeaders = useCallback(async () => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    return {
      'Content-Type': 'application/json',
      ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
    };
  }, [supabase]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchQuery);
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const fetchWorkers = useCallback(async (silent = false) => {
    try {
      if (!silent) setWorkersLoading(true);
      const headers = await getAuthHeaders();
      const res = await fetch('/api/admin/workers', { headers, cache: 'no-store' });
      if (!res.ok) {
        throw new Error('Daftar perangkat belum dapat diperbarui.');
      }
      const data = await res.json();
      const list: WorkerItem[] = data.items || data.workers || [];
      setWorkers(list);
      setWorkerQueueSummary({
        readyJobsCount: typeof data?.readyJobsCount === 'number' ? data.readyJobsCount : null,
        needsReconciliationCount:
          typeof data?.needsReconciliationCount === 'number' ? data.needsReconciliationCount : null,
        oldestReadyAt: typeof data?.oldestReadyAt === 'string' ? data.oldestReadyAt : null,
        lastActivityAt: typeof data?.lastActivityAt === 'string' ? data.lastActivityAt : null,
      });
      setSelectedWorkerId((prev) => {
        if (prev && list.some((w) => w.id === prev)) return prev;
        const active = list.find((w) => w.enabled);
        return active ? active.id : '';
      });
    } catch (err) {
      if (silent) {
        setPollingWarning('Gagal menyegarkan data sementara, mencoba lagi…');
      } else {
        console.error('Failed to fetch workers', err);
      }
    } finally {
      if (!silent) setWorkersLoading(false);
    }
  }, [getAuthHeaders]);

  const fetchSummary = useCallback(async (silent = false) => {
    try {
      if (!silent && summaryLoadedDateRef.current !== summaryDate) {
        setSummaryError(false);
      }
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/summary?date=${summaryDate}`, {
        headers,
        cache: 'no-store',
      });
      if (res.ok) {
        const data = await res.json();
        setSummary(data);
        summaryLoadedDateRef.current = summaryDate;
        setSummaryError(false);
      } else if (!silent && summaryLoadedDateRef.current !== summaryDate) {
        setSummary(null);
        setSummaryError(true);
      } else {
        setPollingWarning('Gagal menyegarkan rekap sementara, mencoba lagi…');
      }
    } catch {
      if (!silent && summaryLoadedDateRef.current !== summaryDate) {
        setSummary(null);
        setSummaryError(true);
      } else {
        setPollingWarning('Gagal menyegarkan rekap sementara, mencoba lagi…');
      }
    }
  }, [getAuthHeaders, summaryDate]);

  const fetchOrders = useCallback(
    async (silent = false) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        if (!silent) setLoading(true);
        if (!silent || !ordersLoadedRef.current) setError(null);
        const headers = await getAuthHeaders();
        const params = new URLSearchParams({
          page: String(page),
          pageSize: String(pageSize),
        });
        if (statusFilter !== 'all') params.set('status', statusFilter);
        if (debouncedQuery.trim()) params.set('q', debouncedQuery.trim());
        if (appliedFromDate) params.set('from', appliedFromDate);
        if (appliedToDate) params.set('to', appliedToDate);

        const res = await fetch(`/api/admin/orders?${params.toString()}`, {
          headers,
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error('Gagal memuat daftar pesanan.');
        }
        const data = await res.json();
        setOrders(data.items || data.orders || []);
        setTotalOrders(data.total ?? (data.items?.length || 0));
        ordersLoadedRef.current = true;
        setError(null);
        setPollingWarning(null);
      } catch (err: unknown) {
        if ((err as Error)?.name === 'AbortError') return;
        if (silent || ordersLoadedRef.current) {
          setPollingWarning('Gagal menyegarkan data sementara, mencoba lagi…');
        } else {
          setError(err instanceof Error ? err.message : 'Terjadi kesalahan saat memuat pesanan.');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [getAuthHeaders, page, pageSize, statusFilter, debouncedQuery, appliedFromDate, appliedToDate]
  );

  useEffect(() => {
    void fetchWorkers();
  }, [fetchWorkers]);

  useEffect(() => {
    void fetchSummary();
  }, [fetchSummary]);

  useEffect(() => {
    void fetchOrders();
  }, [fetchOrders]);

  // Lightweight 15s polling when tab is visible and no modal is open
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (confirmModal || activeReceipt) return;
      void fetchOrders(true);
      void fetchSummary(true);
      void fetchWorkers(true);
    }, 15000);
    return () => clearInterval(timer);
  }, [fetchOrders, fetchSummary, fetchWorkers, confirmModal, activeReceipt]);

  const handleOpenFile = async (orderId: string, kind: 'document' | 'proof') => {
    const preview = window.open('about:blank', '_blank');
    if (!preview) {
      m3Toast.error('Izinkan tab baru untuk membuka berkas.');
      return;
    }
    preview.opener = null;
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/orders/${orderId}/document?kind=${kind}`, { headers });
      const data = await res.json().catch(() => null);
      if (!res.ok || typeof data?.url !== 'string') {
        throw new Error(
          res.status === 410 ? 'Berkas sudah dihapus atau belum diunggah.' : 'Gagal membuka berkas.'
        );
      }
      preview.location.replace(data.url);
    } catch (err: unknown) {
      preview.close();
      m3Toast.error(err instanceof Error ? err.message : 'Gagal membuka berkas.');
    }
  };

  const handleOpenReceipt = async (orderId: string) => {
    try {
      setLoadingReceipt(true);
      setShowDeviceInfo(false);
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/orders/${orderId}/receipt`, { headers });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memuat rincian pesanan.');
      setActiveReceipt(data);
    } catch (err: unknown) {
      m3Toast.error(err instanceof Error ? err.message : 'Gagal memuat rincian pesanan.');
    } finally {
      setLoadingReceipt(false);
    }
  };

  const executeAdminAction = async (
    order: Order,
    action: AdminAction,
    extraBody?: Record<string, unknown>
  ) => {
    try {
      setProcessingOrderId(order.id);
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/orders/${order.id}/action`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action,
          expectedVersion: (order as Order & { version?: number }).version,
          ...extraBody,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const msg =
          typeof data?.error === 'string'
            ? data.error
            : typeof data?.error?.message === 'string'
              ? data.error.message
              : res.status === 409
                ? 'Pesanan sudah berubah. Data akan dimuat ulang.'
                : 'Tindakan gagal dijalankan. Silakan coba lagi.';
        if (res.status === 409) {
          void fetchOrders(true);
        }
        throw new Error(msg);
      }
      m3Toast.success('Status pesanan diperbarui.');
      await Promise.all([fetchOrders(true), fetchSummary(true), fetchWorkers(true)]);
      setConfirmModal(null);
      setRejectReason('');
      setConfirmChecked(false);
    } catch (err: unknown) {
      if (err instanceof TypeError) {
        m3Toast.error('Koneksi jaringan terputus. Perubahan belum tersimpan, coba lagi.');
      } else {
        m3Toast.error(err instanceof Error ? err.message : 'Tindakan gagal dijalankan.');
      }
    } finally {
      setProcessingOrderId(null);
    }
  };

  const todayJakarta = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(
    new Date()
  );
  const totalPages = Math.max(1, Math.ceil(totalOrders / pageSize));
  const selectedWorker = workers.find((w) => w.id === selectedWorkerId);
  const hasActiveWorker = workers.some((w) => w.enabled);
  const fallbackReadyCount = orders.filter((o) =>
    o.print_jobs?.some((job) => job.status === 'ready')
  ).length;
  const fallbackReconcileCount = orders.filter((o) =>
    o.print_jobs?.some((job) => job.status === 'needs_reconciliation')
  ).length;
  const readyJobsCount = workerQueueSummary.readyJobsCount ?? fallbackReadyCount;
  const needsReconciliationCount =
    workerQueueSummary.needsReconciliationCount ?? fallbackReconcileCount;

  const statusChips = [
    { key: 'all', label: COPY_PAGES.admin.text009 },
    { key: 'pending_verification', label: COPY_PAGES.admin.text010 },
    { key: 'queued', label: 'Antrean anggota' },
    { key: 'approved', label: COPY_PAGES.admin.text011 },
    { key: 'delivered', label: COPY_PAGES.admin.text012 },
    { key: 'cancelled', label: COPY_PAGES.admin.text013 },
  ];

  const tabTitles: Record<typeof activeTab, { title: string; subtitle: string }> = {
    orders: {
      title: COPY_PAGES.admin.text002,
      subtitle: COPY_PAGES.admin.text004,
    },
    summary: {
      title: COPY_PAGES.admin.text003,
      subtitle: 'Ringkasan jumlah pesanan, halaman dipesan, dan pembayaran terverifikasi harian.',
    },
    workers: {
      title: 'Perangkat cetak',
      subtitle: 'Status registrasi worker dan pilihan perangkat tujuan antrean cetak.',
    },
  };

  return (
    <div className="max-w-[1200px] mx-auto page-padding pt-6 md:pt-8 page-bottom space-y-6">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-headlineMedium font-display text-[var(--md-sys-color-on-surface)]">
            {tabTitles[activeTab].title}
          </h1>
          <p className="text-bodyMedium text-[var(--md-sys-color-on-surface-variant)] mt-1">
            {tabTitles[activeTab].subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {activeTab === 'summary' && (
            <div className="flex items-center gap-2">
              <label
                htmlFor="summary-date"
                className="text-labelMedium text-[var(--md-sys-color-on-surface-variant)]"
              >
                {COPY_PAGES.admin.text003}
              </label>
              <input
                id="summary-date"
                type="date"
                value={summaryDate}
                onChange={(e) => setSummaryDate(e.target.value)}
                className="h-10 px-3 rounded-lg border border-[var(--md-sys-color-outline)] bg-[var(--md-sys-color-surface)] text-bodyMedium text-[var(--md-sys-color-on-surface)]"
              />
            </div>
          )}
          <Button
            variant="secondary"
            onClick={() => {
              void fetchOrders();
              void fetchSummary();
              void fetchWorkers();
            }}
            disabled={loading}
          >
            <ArrowClockwiseDuotone className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Muat ulang
          </Button>
        </div>
      </header>

      {IS_SIMULATION && (
        <div
          role="status"
          className="flex items-start gap-2.5 p-4 rounded-2xl bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)] text-bodySmall w-full"
        >
          <WarningCircleDuotone className="w-4 h-4 shrink-0 mt-0.5" aria-hidden={true} />
          <span>{COPY_SIMULATION_DISCLOSURE}</span>
        </div>
      )}

      {pollingWarning && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 p-3.5 px-4 rounded-2xl bg-[var(--md-sys-color-surface-container-high)] border border-[var(--md-sys-color-outline-variant)] text-bodySmall text-[var(--md-sys-color-on-surface-variant)]"
        >
          <span className="flex items-center gap-2">
            <WarningCircleDuotone className="w-4 h-4 shrink-0 text-[var(--md-sys-color-primary)]" aria-hidden={true} />
            <span>{pollingWarning}</span>
          </span>
          <Button
            variant="ghost"
            onClick={() => {
              void fetchOrders(true);
              void fetchSummary(true);
              void fetchWorkers(true);
            }}
          >
            Coba lagi
          </Button>
        </div>
      )}

      {/* TAB 1: REKAP HARIAN */}
      {activeTab === 'summary' && (
        <section aria-label={COPY_PAGES.admin.text003} className="space-y-6">
          {summaryError ? (
            <div className="rounded-2xl border border-[var(--md-sys-color-outline-variant)] p-4 sm:p-6 flex items-center justify-between gap-4">
              <span className="text-bodyMedium text-[var(--md-sys-color-error)]">
                {COPY_PAGES.admin.text021}
              </span>
              <Button variant="ghost" onClick={() => void fetchSummary()}>
                Coba lagi
              </Button>
            </div>
          ) : (
            <div className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] p-4 sm:p-6 grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="space-y-2">
                <p className="text-labelMedium text-[var(--md-sys-color-on-surface-variant)]">
                  {COPY_PAGES.admin.text005}
                </p>
                <p className="text-headlineSmall font-display tabular-nums text-[var(--md-sys-color-on-surface)]">
                  {summary ? <CountUp value={summary.orderCount} duration={0.6} /> : '—'}
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-labelMedium text-[var(--md-sys-color-on-surface-variant)]">
                  {COPY_PAGES.admin.text006}
                </p>
                <p className="text-headlineSmall font-display tabular-nums text-[var(--md-sys-color-on-surface)]">
                  {summary ? <CountUp value={summary.pages} duration={0.6} /> : '—'}
                </p>
                <p className="text-bodySmall text-[var(--md-sys-color-on-surface-variant)] max-w-[40ch]">
                  {COPY_PAGES.admin.text024}
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-labelMedium text-[var(--md-sys-color-on-surface-variant)]">
                  {COPY_PAGES.admin.text007}
                </p>
                <p className="text-headlineSmall font-display tabular-nums text-[var(--md-sys-color-on-surface)]">
                  {summary ? (
                    <CountUp
                      value={summary.revenueVerified}
                      formatter={(n) => `Rp ${n.toLocaleString('id-ID')}`}
                      duration={0.6}
                    />
                  ) : (
                    '—'
                  )}
                </p>
                <p className="text-bodySmall text-[var(--md-sys-color-on-surface-variant)] max-w-[40ch]">
                  {summaryDate === todayJakarta ? COPY_PAGES.admin.text022 : COPY_PAGES.admin.text023}
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] p-4 sm:p-5">
            <p className="text-bodyMedium text-[var(--md-sys-color-on-surface-variant)]">
              Ingin melihat daftar pesanan pada tanggal <strong className="text-[var(--md-sys-color-on-surface)]">{summaryDate}</strong>?
            </p>
            <Button
              variant="secondary"
              onClick={() => {
                setFromDate(summaryDate);
                setToDate(summaryDate);
                setAppliedFromDate(summaryDate);
                setAppliedToDate(summaryDate);
                setPage(1);
                setActiveTab('orders');
              }}
            >
              Lihat pesanan tanggal ini
            </Button>
          </div>
        </section>
      )}

      {/* TAB 2: PERANGKAT CETAK */}
      {activeTab === 'workers' && (
        <section aria-label="Daftar perangkat cetak" className="space-y-4">
          <div
            role="status"
            className="flex items-start gap-2.5 p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] text-bodySmall text-[var(--md-sys-color-on-surface-variant)]"
          >
            <ClockDuotone className="w-4 h-4 shrink-0 mt-0.5 text-[var(--md-sys-color-primary)]" aria-hidden={true} />
            <span>
              Status berikut menunjukkan registrasi worker di basis data, bukan sinyal heartbeat real-time. Periksa printer fisik di sekretariat jika antrean tidak bergerak.
            </span>
          </div>

          {(readyJobsCount > 0 || needsReconciliationCount > 0) && (
            <div className="space-y-2">
              {readyJobsCount > 0 && (
                <div
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-2 p-4 rounded-2xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] text-bodySmall"
                >
                  <span>
                    Ada <strong>{readyJobsCount}</strong> pekerjaan cetak berstatus siap antrean (menunggu perangkat sekretariat aktif untuk memproses).
                  </span>
                </div>
              )}
              {needsReconciliationCount > 0 && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 p-4 rounded-2xl bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)] text-bodySmall"
                >
                  <span>
                    Ada <strong>{needsReconciliationCount}</strong> pekerjaan berstatus perlu rekonsiliasi yang menunggu pemeriksaan operator di tab Pesanan.
                  </span>
                </div>
              )}
            </div>
          )}

          {workersLoading ? (
            <div className="p-6 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] text-bodyMedium text-[var(--md-sys-color-on-surface-variant)]">
              Memuat daftar perangkat…
            </div>
          ) : workers.length === 0 ? (
            <div className="p-6 rounded-2xl bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] text-bodyMedium">
              Belum ada perangkat cetak aktif yang terdaftar.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {workers.map((w) => {
                const isSelected = selectedWorkerId === w.id;
                const isFake = w.printerKey.toLowerCase().includes('fake');
                return (
                  <div
                    key={w.id}
                    className={`rounded-2xl p-5 border space-y-3 transition-colors ${
                      isSelected
                        ? 'bg-[var(--md-sys-color-secondary-container)]/35 border-[var(--md-sys-color-primary)]'
                        : 'bg-[var(--md-sys-color-surface-container-low)] border-[var(--md-sys-color-outline-variant)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span className="w-10 h-10 rounded-xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center shrink-0">
                          <PrinterDuotone className="w-5 h-5" aria-hidden={true} />
                        </span>
                        <div>
                          <h2 className="text-titleMedium font-semibold text-[var(--md-sys-color-on-surface)] font-mono">
                            {w.printerKey}
                          </h2>
                          <p className="text-bodySmall text-[var(--md-sys-color-on-surface-variant)] font-mono">
                            ID ···{w.id.slice(-8)}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`text-labelSmall px-2.5 py-1 rounded-full font-medium ${
                          w.enabled
                            ? 'bg-[var(--md-custom-color-success-container)] text-[var(--md-custom-color-on-success-container)]'
                            : 'bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)]'
                        }`}
                      >
                        {w.enabled ? 'Terdaftar aktif' : 'Nonaktif'}
                      </span>
                    </div>

                    <p className="text-bodySmall text-[var(--md-sys-color-on-surface-variant)]">
                      {isFake
                        ? 'Perangkat uji simulasi (tidak mencetak ke kertas fisik).'
                        : 'Worker printer fisik terdaftar untuk antrean produksi.'}
                    </p>

                    <div className="flex items-center justify-between pt-2 border-t border-[var(--md-sys-color-outline-variant)]/60">
                      <span className="text-labelSmall text-[var(--md-sys-color-on-surface-variant)]">
                        {isSelected ? 'Dipilih untuk persetujuan pesanan' : 'Tersedia'}
                      </span>
                      <Button
                        variant={isSelected ? 'secondary' : 'outline'}
                        disabled={!w.enabled || isSelected}
                        onClick={() => {
                          setSelectedWorkerId(w.id);
                          m3Toast.success(`Perangkat tujuan diatur ke ${w.printerKey}.`);
                        }}
                      >
                        {isSelected ? 'Terpilih' : 'Pilih perangkat'}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: PESANAN (DEFAULT) */}
      {activeTab === 'orders' && (
        <>
          {/* Compact Summary Strip */}
          {!summaryError && summary && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] px-4 py-3 flex items-baseline justify-between">
                <span className="text-labelMedium text-[var(--md-sys-color-on-surface-variant)]">
                  Hari ini ({summaryDate})
                </span>
                <span className="text-titleMedium font-display tabular-nums text-[var(--md-sys-color-on-surface)]">
                  {summary.orderCount} pesanan
                </span>
              </div>
              <div className="rounded-xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] px-4 py-3 flex items-baseline justify-between">
                <span className="text-labelMedium text-[var(--md-sys-color-on-surface-variant)]">
                  {COPY_PAGES.admin.text006}
                </span>
                <span className="text-titleMedium font-display tabular-nums text-[var(--md-sys-color-on-surface)]">
                  {summary.pages}
                </span>
              </div>
              <div className="rounded-xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] px-4 py-3 flex items-baseline justify-between">
                <span className="text-labelMedium text-[var(--md-sys-color-on-surface-variant)]">
                  Terverifikasi
                </span>
                <span className="text-titleMedium font-display tabular-nums text-[var(--md-sys-color-primary)]">
                  Rp {summary.revenueVerified.toLocaleString('id-ID')}
                </span>
              </div>
            </div>
          )}

          {/* Filter & Worker Target Box */}
          <section
            aria-label="Filter pesanan"
            className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] p-4 sm:p-6 space-y-4"
          >
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
              <div className="lg:col-span-7">
                <label
                  htmlFor="admin-search-input"
                  className="flex items-center gap-1.5 text-labelMedium text-[var(--md-sys-color-on-surface-variant)] mb-1.5"
                >
                  <MagnifyingGlassDuotone className="w-4 h-4" aria-hidden={true} />
                  {COPY_PAGES.admin.text008}
                </label>
                <input
                  id="admin-search-input"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={COPY_PAGES.admin.text016}
                  className="w-full h-11 px-4 rounded-xl border border-[var(--md-sys-color-outline)] bg-[var(--md-sys-color-surface)] text-bodyMedium text-[var(--md-sys-color-on-surface)] focus-visible:outline-2 focus-visible:outline-[var(--md-sys-color-primary)]"
                />
              </div>

              <div className="lg:col-span-5">
                <label
                  htmlFor="worker-select"
                  className="flex items-center gap-1.5 text-labelMedium text-[var(--md-sys-color-on-surface-variant)] mb-1.5"
                >
                  <PrinterDuotone className="w-4 h-4" aria-hidden={true} />
                  {COPY_PAGES.admin.text025}
                </label>
                {hasActiveWorker ? (
                  <select
                    id="worker-select"
                    value={selectedWorkerId}
                    onChange={(e) => setSelectedWorkerId(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-[var(--md-sys-color-outline)] bg-[var(--md-sys-color-surface)] text-bodyMedium text-[var(--md-sys-color-on-surface)]"
                  >
                    {workers.map((w) => (
                      <option key={w.id} value={w.id} disabled={!w.enabled}>
                        {formatWorkerOption(w)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="text-bodySmall text-[var(--md-sys-color-error)] py-2">
                    Belum ada perangkat cetak aktif yang terdaftar.
                  </p>
                )}
              </div>
            </div>

            {/* Status Chips */}
            <div className="flex flex-wrap items-center gap-2">
              {statusChips.map((chip) => (
                <button
                  type="button"
                  key={chip.key}
                  className={`px-3 py-1.5 rounded-full text-sm font-medium border transition-colors ${
                    statusFilter === chip.key
                      ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] border-transparent'
                      : 'border-[var(--md-sys-color-outline)] text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-on-surface)]/5'
                  }`}
                  onClick={() => {
                    setStatusFilter(chip.key);
                    setPage(1);
                  }}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {/* Date Range Filters */}
            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
              <div className="flex flex-col sm:flex-row gap-3">
                <div>
                  <label
                    htmlFor="filter-from"
                    className="block text-labelSmall text-[var(--md-sys-color-on-surface-variant)] mb-1"
                  >
                    Dari tanggal
                  </label>
                  <input
                    id="filter-from"
                    type="date"
                    value={fromDate}
                    onChange={(e) => setFromDate(e.target.value)}
                    className="h-10 px-3 rounded-lg border border-[var(--md-sys-color-outline)] bg-[var(--md-sys-color-surface)] text-bodyMedium"
                  />
                </div>
                <div>
                  <label
                    htmlFor="filter-to"
                    className="block text-labelSmall text-[var(--md-sys-color-on-surface-variant)] mb-1"
                  >
                    Sampai tanggal
                  </label>
                  <input
                    id="filter-to"
                    type="date"
                    value={toDate}
                    onChange={(e) => setToDate(e.target.value)}
                    className="h-10 px-3 rounded-lg border border-[var(--md-sys-color-outline)] bg-[var(--md-sys-color-surface)] text-bodyMedium"
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setAppliedFromDate(fromDate);
                    setAppliedToDate(toDate);
                    setPage(1);
                  }}
                >
                  <CalendarBlankDuotone className="w-4 h-4" />
                  {COPY_PAGES.admin.text014}
                </Button>
                {(appliedFromDate || appliedToDate || searchQuery || statusFilter !== 'all') && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setFromDate('');
                      setToDate('');
                      setAppliedFromDate('');
                      setAppliedToDate('');
                      setSearchQuery('');
                      setDebouncedQuery('');
                      setStatusFilter('all');
                      setPage(1);
                    }}
                  >
                    {COPY_PAGES.admin.text015}
                  </Button>
                )}
              </div>
            </div>
          </section>

          {/* Orders List */}
          <section aria-label="Daftar pesanan" className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-labelLarge text-[var(--md-sys-color-on-surface-variant)]">
                {formatCopy(COPY_PAGES.admin.text017, { total: totalOrders })}
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="p-4 rounded-xl bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] text-bodyMedium flex flex-wrap items-center justify-between gap-3"
              >
                <span>{error}</span>
                <Button variant="ghost" onClick={() => void fetchOrders()}>
                  Coba lagi
                </Button>
              </div>
            )}

            {(readyJobsCount > 0 || needsReconciliationCount > 0) && (
              <div className="space-y-2">
                {readyJobsCount > 0 && (
                  <div
                    role="status"
                    className="p-3.5 px-4 rounded-xl bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] text-bodySmall"
                  >
                    Terdapat <strong>{readyJobsCount}</strong> pesanan dalam antrean cetak menunggu perangkat sekretariat aktif.
                  </div>
                )}
                {needsReconciliationCount > 0 && (
                  <div
                    role="alert"
                    className="p-3.5 px-4 rounded-xl bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)] text-bodySmall"
                  >
                    Terdapat <strong>{needsReconciliationCount}</strong> pesanan berstatus perlu rekonsiliasi yang membutuhkan pemeriksaan hasil cetak oleh operator.
                  </div>
                )}
              </div>
            )}

            {loading ? (
              <div className="space-y-3" aria-busy="true">
                <div className="h-32 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] animate-pulse" />
                <div className="h-32 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] animate-pulse" />
              </div>
            ) : orders.length === 0 ? (
              <div className="p-8 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)] text-center space-y-2">
                <p className="text-titleMedium text-[var(--md-sys-color-on-surface)]">
                  {COPY_PAGES.admin.text019}
                </p>
                <p className="text-bodyMedium text-[var(--md-sys-color-on-surface-variant)]">
                  {COPY_PAGES.admin.text020}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {orders.map((order) => {
                  const isBusy = processingOrderId === order.id;
                  const statusStr = order.status as string;
                  const isQueued = statusStr === 'queued';
                  const isPrintableQueue = order.status === 'approved' || isQueued;
                  const isPendingPayment =
                    order.payment_status === 'pending' && order.status !== 'cancelled';
                  const canApprove =
                    order.status === 'pending_verification' &&
                    order.payment_status === 'verified' &&
                    Boolean(selectedWorkerId) &&
                    Boolean(selectedWorker?.enabled);
                  const canDeliver = isPrintableQueue;
                  const canReprint = isPrintableQueue && Boolean(selectedWorker?.enabled);
                  const reconcileJob = order.print_jobs?.find(
                    (job) => job.status === 'needs_reconciliation'
                  );
                  const canCancel =
                    order.status !== 'cancelled' && order.status !== 'delivered';

                  return (
                    <div
                      key={order.id}
                      className="rounded-2xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)]/60 p-6 space-y-4"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-3">
                            <span className="font-mono text-[22px] leading-7 font-bold tracking-tight text-[var(--md-sys-color-primary)]">
                              {(order as Order & { pickupCode?: string; pickup_code?: string })
                                .pickupCode ||
                                (order as Order & { pickup_code?: string }).pickup_code ||
                                order.id.slice(0, 8)}
                            </span>
                            <span className="text-[16px] font-semibold text-[var(--md-sys-color-on-surface)]">
                              {order.customer_name}
                            </span>
                          </div>
                          <p className="text-[14px] text-[var(--md-sys-color-on-surface-variant)]">
                            {(order as Order & { contact?: string; customer_contact?: string })
                              .contact ||
                              (order as Order & { customer_contact?: string }).customer_contact ||
                              '—'}{' '}
                            · {formatWib(order.created_at)}
                          </p>
                        </div>

                        <div className="flex flex-col sm:items-end gap-1.5">
                          <span className="text-labelSmall px-2.5 py-0.5 rounded-full bg-[var(--md-sys-color-surface-container-high)]">
                            {order.memberStatus === 'verified'
                              ? 'Anggota ARSC'
                              : order.memberStatus === 'guest' || !order.memberStatus
                                ? 'Tamu'
                                : 'Status anggota belum terverifikasi'}
                          </span>
                          <span className="text-labelSmall text-[var(--md-sys-color-on-surface-variant)]">
                            Pembayaran:{' '}
                            {order.payment_status === 'verified'
                              ? 'Terverifikasi'
                              : order.payment_status === 'rejected'
                                ? 'Ditolak'
                                : 'Menunggu verifikasi'}
                          </span>
                          <AnimatePresence mode="wait">
                            <motion.span
                              key={order.status}
                              initial={reduced ? { opacity: 1 } : { opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={reduced ? { opacity: 1 } : { opacity: 0 }}
                              transition={m3Transition('effectsFast', reduced)}
                            >
                              <StatusBadge status={order.status} />
                            </motion.span>
                          </AnimatePresence>
                          <span className="text-[24px] leading-8 font-bold tabular-nums text-[var(--md-sys-color-on-surface)]">
                            Rp {order.amount_due.toLocaleString('id-ID')}
                          </span>
                        </div>
                      </div>

                      <p className="text-bodyMedium text-[var(--md-sys-color-on-surface-variant)]">
                        {formatCopy(COPY_PAGES.admin.text032, {
                          pages: order.pages,
                          copies: order.copies,
                          color: order.color_mode === 'color' ? 'Berwarna' : 'Hitam putih',
                          paper: order.paper_size,
                        })}
                      </p>

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--md-sys-color-outline-variant)]">
                        <Button
                          variant="outline"
                          onClick={() => void handleOpenFile(order.id, 'document')}
                        >
                          <FileTextDuotone className="w-4 h-4" />
                          {COPY_PAGES.admin.text033}
                        </Button>

                        <Button
                          variant="outline"
                          onClick={() => void handleOpenFile(order.id, 'proof')}
                        >
                          <ImageDuotone className="w-4 h-4" />
                          {COPY_PAGES.admin.text034}
                        </Button>

                        <Button
                          variant="ghost"
                          onClick={() => void handleOpenReceipt(order.id)}
                          disabled={loadingReceipt}
                        >
                          <ReceiptDuotone className="w-4 h-4" />
                          {COPY_PAGES.admin.text035}
                        </Button>

                        <div className="flex-1" />

                        {isPendingPayment && (
                          <>
                            <Button
                              variant="ghost"
                              onClick={() => setConfirmModal({ type: 'reject', order })}
                              disabled={isBusy}
                            >
                              <XCircleDuotone className="w-4 h-4" />
                              {COPY_PAGES.admin.text045}
                            </Button>
                            <Button
                              variant="default"
                              onClick={() => setConfirmModal({ type: 'verify', order })}
                              disabled={isBusy}
                            >
                              <CheckCircleDuotone className="w-4 h-4" />
                              {COPY_PAGES.admin.text038}
                            </Button>
                          </>
                        )}

                        {canApprove && (
                          <Button
                            variant="default"
                            onClick={() => setConfirmModal({ type: 'approve', order })}
                            disabled={isBusy}
                          >
                            <PrinterDuotone className="w-4 h-4" />
                            {COPY_PAGES.admin.text039}
                          </Button>
                        )}

                        {reconcileJob && (
                          <Button
                            variant="secondary"
                            onClick={() => {
                              setConfirmChecked(false);
                              setConfirmModal({
                                type: 'reconcile',
                                order,
                                backendJobId: reconcileJob.backend_job_id ?? null,
                              });
                            }}
                            disabled={isBusy}
                          >
                            <WarningCircleDuotone className="w-4 h-4" />
                            Periksa &amp; rekonsiliasi
                          </Button>
                        )}

                        {canDeliver && (
                          <Button
                            variant="default"
                            onClick={() => {
                              setConfirmChecked(false);
                              setConfirmModal({ type: 'deliver', order });
                            }}
                            disabled={isBusy}
                          >
                            <CheckCircleDuotone className="w-4 h-4" />
                            Konfirmasi penyerahan
                          </Button>
                        )}

                        {canReprint && (
                          <Button
                            variant="secondary"
                            onClick={() => {
                              setConfirmChecked(false);
                              setConfirmModal({ type: 'reprint', order });
                            }}
                            disabled={isBusy}
                          >
                            <ArrowClockwiseDuotone className="w-4 h-4" />
                            {COPY_PAGES.admin.text037}
                          </Button>
                        )}

                        {canCancel && (
                          <Button
                            variant="ghost"
                            onClick={() => setConfirmModal({ type: 'cancel', order })}
                            disabled={isBusy}
                          >
                            <XCircleDuotone className="w-4 h-4" />
                            {COPY_PAGES.admin.text036}
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Pagination */}
            <div className="flex items-center justify-between pt-2">
              <p className="text-bodySmall text-[var(--md-sys-color-on-surface-variant)]">
                {formatCopy(COPY_PAGES.admin.text018, { page, pages: totalPages })}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page <= 1}
                >
                  <ArrowLeftDuotone className="w-4 h-4" />
                  Sebelumnya
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                >
                  Berikutnya
                  <ArrowRightDuotone className="w-4 h-4" />
                </Button>
              </div>
            </div>
          </section>
        </>
      )}

      {/* Receipt Dialog / Bottom Sheet */}
      <M3ResponsiveDialog
        open={Boolean(activeReceipt)}
        onOpenChange={(open) => {
          if (!open) setActiveReceipt(null);
        }}
        title="Rincian pesanan"
      >
        {activeReceipt && (
          <div className="space-y-4">
            {IS_SIMULATION && (
              <div className="p-3 rounded-lg bg-[var(--md-sys-color-tertiary-container)] text-[var(--md-sys-color-on-tertiary-container)] text-bodySmall">
                {COPY_SIMULATION_DISCLOSURE}
              </div>
            )}

            <div className="p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono text-titleMedium font-bold">
                  {activeReceipt.order.pickupCode}
                </span>
                <StatusBadge status={activeReceipt.order.status} />
              </div>
              <p className="text-bodyMedium font-medium">{activeReceipt.order.customerName}</p>
              <p className="text-bodyMedium tabular-nums">
                Rp {activeReceipt.order.amountDue.toLocaleString('id-ID')}
              </p>
            </div>

            {activeReceipt.jobs.some((job) => job.lastErrorCode === 'PAPER_OUT') && (
              <p
                role="alert"
                className="p-3 rounded-lg bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] text-bodySmall"
              >
                {COPY_PAGES.admin.text073}
              </p>
            )}

            <div className="space-y-2">
              <h3 className="text-titleSmall font-semibold">Riwayat proses</h3>
              {activeReceipt.events.length === 0 ? (
                <p className="text-bodySmall text-[var(--md-sys-color-on-surface-variant)]">
                  Belum ada catatan proses.
                </p>
              ) : (
                <ul className="space-y-1.5 text-bodySmall">
                  {activeReceipt.events.map((ev) => (
                    <li key={ev.eventId} className="flex justify-between gap-2">
                      <span>{formatReceiptEvent(ev.type)}</span>
                      <span className="text-[var(--md-sys-color-on-surface-variant)]">
                        {formatWib(ev.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setShowDeviceInfo((v) => !v)}
                className="text-labelLarge text-[var(--md-sys-color-primary)] underline"
              >
                Informasi perangkat
              </button>
              {showDeviceInfo && (
                <div className="p-3 rounded-lg bg-[var(--md-sys-color-surface-container)] text-bodySmall space-y-1">
                  {activeReceipt.jobs.map((job) => (
                    <div key={job.id} className="space-y-0.5">
                      <p>Perangkat: {job.printerKey}</p>
                      <p className="break-all">Nomor proses: {job.backendJobId || '—'}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <p className="text-bodySmall text-[var(--md-sys-color-on-surface-variant)]">
              Status proses belum membuktikan hasil cetak fisik. Petugas tetap perlu memeriksa
              dokumen.
            </p>

            <div className="flex justify-end">
              <Button variant="secondary" onClick={() => setActiveReceipt(null)}>
                Tutup
              </Button>
            </div>
          </div>
        )}
      </M3ResponsiveDialog>

      {/* Action Confirmation Dialogs */}
      <M3ResponsiveDialog
        open={Boolean(confirmModal)}
        onOpenChange={(open) => {
          if (!open) setConfirmModal(null);
        }}
        title={
          confirmModal?.type === 'verify'
            ? COPY_PAGES.admin.text046
            : confirmModal?.type === 'reject'
              ? COPY_PAGES.admin.text041
              : confirmModal?.type === 'approve'
                ? COPY_PAGES.admin.text048
                : confirmModal?.type === 'deliver'
                  ? 'Dokumen sudah diserahkan?'
                  : confirmModal?.type === 'reprint'
                    ? 'Cetak ulang pesanan?'
                    : confirmModal?.type === 'reconcile'
                      ? 'Rekonsiliasi hasil cetak?'
                      : 'Batalkan pesanan?'
        }
      >
        {confirmModal?.type === 'verify' && (
          <div className="space-y-4">
            <p className="text-bodyMedium">
              {formatCopy(COPY_PAGES.admin.text047, {
                amount: `Rp ${confirmModal.order.amount_due.toLocaleString('id-ID')}`,
              })}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirmModal(null)}>
                {COPY_PAGES.admin.text044}
              </Button>
              <Button
                variant="default"
                onClick={() => void executeAdminAction(confirmModal.order, 'verify_payment')}
                disabled={processingOrderId === confirmModal.order.id}
              >
                {COPY_PAGES.admin.text038}
              </Button>
            </div>
          </div>
        )}

        {confirmModal?.type === 'reject' && (
          <div className="space-y-4">
            <input
              id="reject-reason-input"
              type="text"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder={COPY_PAGES.admin.text043}
              className="w-full h-12 px-4 rounded-xl border border-[var(--md-sys-color-outline)] bg-[var(--md-sys-color-surface)] text-bodyMedium"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirmModal(null)}>
                {COPY_PAGES.admin.text044}
              </Button>
              <Button
                variant="default"
                onClick={() =>
                  void executeAdminAction(confirmModal.order, 'reject_payment', {
                    reason: rejectReason.trim(),
                  })
                }
                disabled={!rejectReason.trim() || processingOrderId === confirmModal.order.id}
              >
                {COPY_PAGES.admin.text045}
              </Button>
            </div>
          </div>
        )}

        {confirmModal?.type === 'approve' && (
          <div className="space-y-4">
            <p className="text-bodyMedium">{COPY_PAGES.admin.text049}</p>
            {selectedWorker?.printerKey.toLowerCase().includes('fake') && (
              <p className="text-bodySmall text-[var(--md-sys-color-on-surface-variant)]">
                Perangkat yang dipilih adalah simulasi. Tidak ada cetak fisik.
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirmModal(null)}>
                {COPY_PAGES.admin.text044}
              </Button>
              <Button
                variant="default"
                onClick={() => {
                  if (!selectedWorker) return;
                  void executeAdminAction(confirmModal.order, 'approve', {
                    workerId: selectedWorker.id,
                    printerKey: selectedWorker.printerKey,
                  });
                }}
                disabled={!selectedWorker || processingOrderId === confirmModal.order.id}
              >
                {COPY_PAGES.admin.text039}
              </Button>
            </div>
          </div>
        )}

        {confirmModal?.type === 'deliver' && (
          <div className="space-y-4">
            <p className="text-bodyMedium">
              {IS_SIMULATION
                ? 'Ini simulasi penyerahan. Tidak ada dokumen fisik yang dicetak atau diserahkan.'
                : 'Periksa hasil cetak dan pastikan dokumen sudah diterima pelanggan sebelum mengonfirmasi.'}
            </p>
            <label className="flex items-start gap-2.5 text-bodyMedium cursor-pointer">
              <input
                type="checkbox"
                checked={confirmChecked}
                onChange={(e) => setConfirmChecked(e.target.checked)}
                className="mt-1 h-4 w-4"
              />
              <span>
                {IS_SIMULATION
                  ? 'Saya mengonfirmasi penyerahan simulasi.'
                  : 'Saya sudah memeriksa hasil dan menyerahkannya kepada pelanggan.'}
              </span>
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirmModal(null)}>
                Belum diserahkan
              </Button>
              <Button
                variant="default"
                onClick={() => void executeAdminAction(confirmModal.order, 'deliver')}
                disabled={!confirmChecked || processingOrderId === confirmModal.order.id}
              >
                Sudah diserahkan
              </Button>
            </div>
          </div>
        )}

        {confirmModal?.type === 'reprint' && (
          <div className="space-y-4">
            <p className="text-bodyMedium flex items-start gap-2">
              <WarningCircleDuotone className="w-5 h-5 shrink-0 text-[var(--md-sys-color-error)]" />
              Hasil sebelumnya mungkin sudah tercetak. Cetak ulang dapat menghasilkan dokumen ganda.
            </p>
            <label className="flex items-start gap-2.5 text-bodyMedium cursor-pointer">
              <input
                type="checkbox"
                checked={confirmChecked}
                onChange={(e) => setConfirmChecked(e.target.checked)}
                className="mt-1 h-4 w-4"
              />
              <span>Saya memahami risiko dokumen ganda.</span>
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirmModal(null)}>
                {COPY_PAGES.admin.text044}
              </Button>
              <Button
                variant="default"
                onClick={() => {
                  if (!selectedWorker) return;
                  void executeAdminAction(confirmModal.order, 'reprint', {
                    workerId: selectedWorker.id,
                    printerKey: selectedWorker.printerKey,
                    acknowledgeDuplicateRisk: true,
                  });
                }}
                disabled={
                  !confirmChecked ||
                  !selectedWorker ||
                  processingOrderId === confirmModal.order.id
                }
              >
                {COPY_PAGES.admin.text037}
              </Button>
            </div>
          </div>
        )}

        {confirmModal?.type === 'reconcile' && (
          <div className="space-y-4">
            <p className="text-bodyMedium">
              Proses cetak sebelumnya memerlukan pemeriksaan petugas. Pastikan hasil cetak fisik di
              printer sudah diperiksa sebelum menandai selesai di perangkat.
            </p>
            <label className="flex items-start gap-2.5 text-bodyMedium cursor-pointer">
              <input
                type="checkbox"
                checked={confirmChecked}
                onChange={(e) => setConfirmChecked(e.target.checked)}
                className="mt-1 h-4 w-4"
              />
              <span>Saya sudah memeriksa hasil cetak fisik di printer.</span>
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirmModal(null)}>
                {COPY_PAGES.admin.text044}
              </Button>
              <Button
                variant="default"
                onClick={() =>
                  void executeAdminAction(confirmModal.order, 'reconcile', {
                    resolution: 'backend_completed',
                    reasonCode: 'OPERATOR_VERIFIED',
                    ...(confirmModal.backendJobId
                      ? { backendJobId: confirmModal.backendJobId }
                      : {}),
                  })
                }
                disabled={!confirmChecked || processingOrderId === confirmModal.order.id}
              >
                Konfirmasi rekonsiliasi
              </Button>
            </div>
          </div>
        )}

        {confirmModal?.type === 'cancel' && (
          <div className="space-y-4">
            <p className="text-bodyMedium">
              Pesanan yang dibatalkan tidak akan diproses lagi. Pastikan pelanggan sudah diberi
              tahu bila ada pembayaran.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirmModal(null)}>
                {COPY_PAGES.admin.text044}
              </Button>
              <Button
                variant="default"
                onClick={() => void executeAdminAction(confirmModal.order, 'cancel')}
                disabled={processingOrderId === confirmModal.order.id}
              >
                {COPY_PAGES.admin.text036}
              </Button>
            </div>
          </div>
        )}
      </M3ResponsiveDialog>
    </div>
  );
}
