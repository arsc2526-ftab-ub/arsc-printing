'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { M3Pressable } from '@/components/m3';
import {
  FileTextDuotone,
  UserCircleDuotone,
  SignOutDuotone,
  CheckCircleDuotone,
  ClockDuotone,
  WarningCircleDuotone,
  XCircleDuotone,
  ArrowClockwiseDuotone,
} from '@/components/icons';
import { COPY_ORDER_STATUS, COPY_JOB_STATUS } from '@/lib/copy';
import type { JobStatus } from '@/types/print-job';

type MemberOrder = {
  id: string;
  pickupCode: string;
  status: string;
  payment_status: string;
  amount_due: number;
  created_at: string;
  pages: number;
  copies: number;
  print_jobs?: { status: string }[];
};

function getFriendlyMemberStatus(order: MemberOrder): {
  label: string;
  tone: 'success' | 'warning' | 'error' | 'neutral';
} {
  if (order.status === 'cancelled') {
    return { label: COPY_ORDER_STATUS.cancelled.label, tone: 'error' };
  }
  if (order.status === 'delivered') {
    return { label: COPY_ORDER_STATUS.delivered.label, tone: 'success' };
  }

  const jobStatus = order.print_jobs?.[0]?.status;
  if (jobStatus && jobStatus in COPY_JOB_STATUS) {
    const label = COPY_JOB_STATUS[jobStatus as JobStatus].label;
    if (jobStatus === 'failed') return { label, tone: 'error' };
    if (jobStatus === 'needs_reconciliation') return { label, tone: 'warning' };
    return { label, tone: 'neutral' };
  }

  if (order.status === 'queued') {
    return { label: 'Masuk antrean cetak', tone: 'neutral' };
  }
  if (order.status in COPY_ORDER_STATUS) {
    return {
      label: COPY_ORDER_STATUS[order.status as keyof typeof COPY_ORDER_STATUS].label,
      tone: order.status === 'pending_verification' ? 'warning' : 'neutral',
    };
  }
  return { label: 'Menunggu proses', tone: 'neutral' };
}

function StatusIcon({ tone }: { tone: 'success' | 'warning' | 'error' | 'neutral' }) {
  if (tone === 'success') {
    return (
      <CheckCircleDuotone
        className="w-5 h-5 text-[var(--md-custom-color-success)] shrink-0"
        aria-hidden={true}
      />
    );
  }
  if (tone === 'error') {
    return (
      <XCircleDuotone
        className="w-5 h-5 text-[var(--md-sys-color-error)] shrink-0"
        aria-hidden={true}
      />
    );
  }
  if (tone === 'warning') {
    return (
      <WarningCircleDuotone
        className="w-5 h-5 text-[var(--md-custom-color-warning)] shrink-0"
        aria-hidden={true}
      />
    );
  }
  return (
    <ClockDuotone
      className="w-5 h-5 text-[var(--md-sys-color-primary)] shrink-0"
      aria-hidden={true}
    />
  );
}

export default function MemberPage() {
  const router = useRouter();
  const [client, setClient] = React.useState<ReturnType<typeof createClient> | null>(null);
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [userEmail, setUserEmail] = React.useState<string | null>(null);
  const [orders, setOrders] = React.useState<MemberOrder[]>([]);
  const [loadingOrders, setLoadingOrders] = React.useState(false);
  const [refreshingOrders, setRefreshingOrders] = React.useState(false);
  const [hasLoadedOrders, setHasLoadedOrders] = React.useState(false);
  const [refreshWarning, setRefreshWarning] = React.useState<string | null>(null);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const hasLoadedOrdersRef = React.useRef(false);

  React.useEffect(() => {
    hasLoadedOrdersRef.current = hasLoadedOrders;
  }, [hasLoadedOrders]);

  const loadOrders = React.useCallback(async (supabase: ReturnType<typeof createClient>, silent = false) => {
    if (!silent && !hasLoadedOrdersRef.current) setLoadingOrders(true);
    else setRefreshingOrders(true);
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        setUserEmail(null);
        setOrders([]);
        setHasLoadedOrders(false);
        hasLoadedOrdersRef.current = false;
        setRefreshWarning(null);
        return;
      }
      setUserEmail(data.session.user.email ?? 'Anggota ARSC');
      const response = await fetch('/api/member/orders', {
        headers: { Authorization: `Bearer ${data.session.access_token}` },
        cache: 'no-store',
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(body?.error?.message ?? 'Riwayat pesanan belum dapat dimuat.');
      }
      setOrders(body?.items ?? []);
      setHasLoadedOrders(true);
      hasLoadedOrdersRef.current = true;
      setError('');
      setRefreshWarning(null);
    } catch (err) {
      if (hasLoadedOrdersRef.current) {
        setRefreshWarning('Gagal menyegarkan sementara, mencoba lagi…');
      } else {
        throw err;
      }
    } finally {
      setLoadingOrders(false);
      setRefreshingOrders(false);
    }
  }, []);

  React.useEffect(() => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return;
    const supabase = createClient();
    setClient(supabase);
    void loadOrders(supabase).catch((e) =>
      setError(e instanceof Error ? e.message : 'Gagal memuat riwayat.')
    );
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserEmail(session?.user.email ?? null);
      if (session) {
        void loadOrders(supabase).catch((e) =>
          setError(e instanceof Error ? e.message : 'Gagal memuat riwayat.')
        );
      } else {
        setOrders([]);
      }
    });
    return () => subscription.unsubscribe();
  }, [loadOrders]);

  // Lightweight 15s polling while signed in and tab is visible
  React.useEffect(() => {
    if (!client || !userEmail) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadOrders(client, true);
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [client, userEmail, loadOrders]);

  async function signIn(event: React.FormEvent) {
    event.preventDefault();
    if (!client) return;
    setBusy(true);
    setError('');
    const { error: authError } = await client.auth.signInWithPassword({ email, password });
    if (authError) {
      setError('Email atau kata sandi tidak cocok, atau akun belum terverifikasi sebagai anggota ARSC.');
    } else {
      setPassword('');
      await loadOrders(client).catch((e) =>
        setError(e instanceof Error ? e.message : 'Gagal memuat riwayat.')
      );
    }
    setBusy(false);
  }

  async function signOut() {
    if (client) await client.auth.signOut();
    setOrders([]);
    setUserEmail(null);
    router.refresh();
  }

  return (
    <div className="max-w-[840px] mx-auto page-padding pt-space8 page-bottom space-y-space6">
      <header className="space-y-space2">
        <div className="flex items-center gap-space3 text-[var(--md-sys-color-primary)]">
          <FileTextDuotone className="w-7 h-7" aria-hidden={true} />
          <span className="text-labelLarge">Akun anggota ARSC</span>
        </div>
        <h1 className="text-headlineMedium-emphasized font-display">Pesanan dan status cetak</h1>
        <p className="text-bodyLarge text-[var(--md-sys-color-on-surface-variant)]">
          Masuk dengan akun anggota ARSC terverifikasi untuk melihat riwayat pesanan.
        </p>
      </header>

      {!client && (
        <div role="status" className="p-space4 rounded-l bg-[var(--md-sys-color-surface-container)] text-bodyMedium">
          Layanan akun tidak tersedia pada mode ini.
        </div>
      )}

      {client && !userEmail && (
        <form
          onSubmit={signIn}
          className="p-space6 rounded-lPlus bg-[var(--md-sys-color-surface-container-low)] shadow-elevation-1 space-y-space4"
        >
          <label className="block text-labelLarge">
            Email anggota
            <input
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-space2 w-full h-12 px-space4 rounded-m bg-[var(--md-sys-color-surface)] border border-[var(--md-sys-color-outline)]"
            />
          </label>
          <label className="block text-labelLarge">
            Kata sandi
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-space2 w-full h-12 px-space4 rounded-m bg-[var(--md-sys-color-surface)] border border-[var(--md-sys-color-outline)]"
            />
          </label>
          {error && (
            <p role="alert" className="text-bodyMedium text-[var(--md-sys-color-error)]">
              {error}
            </p>
          )}
          <M3Pressable
            disabled={busy}
            type="submit"
            pair="primary"
            className="w-full min-h-12 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-labelLarge-emphasized flex items-center justify-center gap-space2"
          >
            <UserCircleDuotone className="w-5 h-5" aria-hidden={true} />
            {busy ? 'Memeriksa…' : 'Masuk sebagai anggota'}
          </M3Pressable>
        </form>
      )}

      {userEmail && (
        <section className="space-y-space4">
          <div className="flex flex-wrap justify-between items-center gap-space3 p-space4 rounded-l bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]">
            <p className="text-bodyMedium">
              Masuk sebagai <strong>{userEmail}</strong>
            </p>
            <div className="flex items-center gap-space2">
              <M3Pressable
                type="button"
                pair="surface"
                disabled={refreshingOrders}
                onClick={() => client && void loadOrders(client, true)}
                className="min-h-10 px-space4 rounded-full flex items-center gap-space2"
              >
                <ArrowClockwiseDuotone
                  className={`w-4 h-4 ${refreshingOrders ? 'animate-spin' : ''}`}
                  aria-hidden={true}
                />
                <span>{refreshingOrders ? 'Memperbarui…' : 'Segarkan'}</span>
              </M3Pressable>
              <M3Pressable
                type="button"
                pair="surface"
                onClick={signOut}
                className="min-h-10 px-space4 rounded-full flex items-center gap-space2"
              >
                <SignOutDuotone className="w-5 h-5" aria-hidden={true} />
                Keluar
              </M3Pressable>
            </div>
          </div>

          <div className="p-space4 rounded-l bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] text-bodyMedium">
            Pesanan anggota langsung masuk antrean cetak tanpa menunggu persetujuan operator. Status pembayaran tetap dicatat untuk verifikasi operator.
          </div>

          {refreshWarning && (
            <div
              role="status"
              className="p-space3 px-space4 rounded-l bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)] flex flex-wrap items-center justify-between gap-space3 text-bodySmall"
            >
              <span className="flex items-center gap-space2">
                <WarningCircleDuotone className="w-4 h-4 shrink-0 text-[var(--md-sys-color-primary)]" aria-hidden={true} />
                <span>{refreshWarning}</span>
              </span>
              <button
                type="button"
                disabled={refreshingOrders}
                onClick={() => client && void loadOrders(client, true)}
                className="text-labelMedium-emphasized text-[var(--md-sys-color-primary)] underline disabled:opacity-50"
              >
                Segarkan sekarang
              </button>
            </div>
          )}

          {error && (
            <p role="alert" className="text-bodyMedium text-[var(--md-sys-color-error)]">
              {error}
            </p>
          )}

          {loadingOrders ? (
            <div className="space-y-space3" aria-busy="true">
              <div className="h-24 rounded-lPlus bg-[var(--md-sys-color-surface-container-low)] animate-pulse" />
              <div className="h-24 rounded-lPlus bg-[var(--md-sys-color-surface-container-low)] animate-pulse" />
            </div>
          ) : orders.length === 0 ? (
            <div className="p-space6 rounded-lPlus bg-[var(--md-sys-color-surface-container-low)] text-bodyMedium text-center">
              Belum ada pesanan anggota.{' '}
              <Link className="text-[var(--md-sys-color-primary)] underline" href="/order">
                Buat pesanan
              </Link>
            </div>
          ) : (
            orders.map((order) => {
              const statusDisplay = getFriendlyMemberStatus(order);
              return (
                <article
                  key={order.id}
                  className="p-space5 rounded-lPlus bg-[var(--md-sys-color-surface-container-low)] shadow-elevation-1 flex flex-col sm:flex-row sm:items-center justify-between gap-space4"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-space3">
                      <h2 className="text-titleMedium-emphasized font-code text-[var(--md-sys-color-primary)]">
                        {order.pickupCode}
                      </h2>
                      <span className="text-titleSmall-emphasized font-code tabular-nums text-[var(--md-sys-color-on-surface)]">
                        Rp {Number(order.amount_due ?? 0).toLocaleString('id-ID')}
                      </span>
                    </div>
                    <p className="text-bodySmall text-[var(--md-sys-color-on-surface-variant)]">
                      {new Date(order.created_at).toLocaleString('id-ID')} · {order.pages} halaman ·{' '}
                      {order.copies} salinan
                    </p>
                    <p className="text-bodySmall">
                      Pembayaran:{' '}
                      <strong>
                        {order.payment_status === 'verified'
                          ? 'Terverifikasi'
                          : order.payment_status === 'rejected'
                            ? 'Ditolak'
                            : 'Menunggu verifikasi operator'}
                      </strong>
                    </p>
                    {(order.print_jobs?.[0]?.status === 'ready' ||
                      (!order.print_jobs?.[0]?.status &&
                        (order.status === 'queued' || order.status === 'approved'))) && (
                      <p className="text-bodySmall text-[var(--md-sys-color-on-surface-variant)]">
                        Pesanan aman di antrean dan akan otomatis dicetak begitu perangkat sekretariat aktif.
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-space3">
                    <span className="inline-flex items-center gap-space1 text-labelMedium">
                      <StatusIcon tone={statusDisplay.tone} />
                      <span>{statusDisplay.label}</span>
                    </span>
                    <Link
                      href={`/track?id=${encodeURIComponent(order.id)}`}
                      className="text-labelLarge text-[var(--md-sys-color-primary)] underline"
                    >
                      Lacak
                    </Link>
                  </div>
                </article>
              );
            })
          )}
        </section>
      )}
    </div>
  );
}
