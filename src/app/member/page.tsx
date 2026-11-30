'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { M3Pressable } from '@/components/m3';
import { FileTextDuotone, UserCircleDuotone, SignOutDuotone, CheckCircleDuotone } from '@/components/icons';

type MemberOrder = { id: string; pickupCode: string; status: string; payment_status: string; amount_due: number; created_at: string; pages: number; copies: number; print_jobs?: {status:string}[] };

export default function MemberPage() {
  const router = useRouter();
  const [client, setClient] = React.useState<ReturnType<typeof createClient> | null>(null);
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [userEmail, setUserEmail] = React.useState<string | null>(null);
  const [orders, setOrders] = React.useState<MemberOrder[]>([]);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  const loadOrders = React.useCallback(async (supabase: ReturnType<typeof createClient>) => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) { setUserEmail(null); return; }
    setUserEmail(data.session.user.email ?? 'Anggota ARSC');
    const response = await fetch('/api/member/orders', { headers: { Authorization: `Bearer ${data.session.access_token}` }, cache: 'no-store' });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error?.message ?? 'Riwayat pesanan belum dapat dimuat.');
    setOrders(body.items ?? []);
  }, []);

  React.useEffect(() => {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return;
    const supabase = createClient(); setClient(supabase);
    void loadOrders(supabase).catch((e) => setError(e instanceof Error ? e.message : 'Gagal memuat riwayat.'));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserEmail(session?.user.email ?? null);
      if (session) void loadOrders(supabase).catch((e) => setError(e instanceof Error ? e.message : 'Gagal memuat riwayat.'));
      else setOrders([]);
    });
    return () => subscription.unsubscribe();
  }, [loadOrders]);

  async function signIn(event: React.FormEvent) {
    event.preventDefault(); if (!client) return;
    setBusy(true); setError('');
    const { error: authError } = await client.auth.signInWithPassword({ email, password });
    if (authError) setError('Email atau kata sandi tidak cocok, atau akun belum terverifikasi sebagai anggota ARSC.');
    else { setPassword(''); await loadOrders(client).catch((e) => setError(e instanceof Error ? e.message : 'Gagal memuat riwayat.')); }
    setBusy(false);
  }

  async function signOut() { if (client) await client.auth.signOut(); setOrders([]); setUserEmail(null); router.refresh(); }

  return <div className="max-w-[840px] mx-auto px-4 md:px-8 py-space8 space-y-space6">
    <header className="space-y-space2"><div className="flex items-center gap-space3 text-[var(--md-sys-color-primary)]"><FileTextDuotone className="w-7 h-7" aria-hidden="true"/><span className="text-labelLarge">Akun anggota ARSC</span></div><h1 className="text-headlineMedium-emphasized font-display">Pesanan dan status cetak</h1><p className="text-bodyLarge text-[var(--md-sys-color-on-surface-variant)]">Masuk dengan akun anggota ARSC terverifikasi untuk melihat riwayat pesanan.</p></header>
    {!client && <div role="status" className="p-space4 rounded-l bg-[var(--md-sys-color-surface-container)] text-bodyMedium">Layanan akun tidak tersedia pada mode ini.</div>}
    {client && !userEmail && <form onSubmit={signIn} className="p-space6 rounded-lPlus bg-[var(--md-sys-color-surface-container-low)] shadow-elevation-1 space-y-space4">
      <label className="block text-labelLarge">Email anggota<input type="email" required autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)} className="mt-space2 w-full h-12 px-space4 rounded-m bg-[var(--md-sys-color-surface)] border border-[var(--md-sys-color-outline)]" /></label>
      <label className="block text-labelLarge">Kata sandi<input type="password" required autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} className="mt-space2 w-full h-12 px-space4 rounded-m bg-[var(--md-sys-color-surface)] border border-[var(--md-sys-color-outline)]" /></label>
      {error && <p role="alert" className="text-bodyMedium text-[var(--md-custom-color-error)]">{error}</p>}
      <M3Pressable disabled={busy} type="submit" pair="primary" className="w-full min-h-12 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-labelLarge-emphasized flex items-center justify-center gap-space2"><UserCircleDuotone className="w-5 h-5" aria-hidden="true"/>{busy?'Memeriksa…':'Masuk sebagai anggota'}</M3Pressable>
    </form>}
    {userEmail && <section className="space-y-space4"><div className="flex flex-wrap justify-between items-center gap-space3 p-space4 rounded-l bg-[var(--md-sys-color-secondary-container)]"><p className="text-bodyMedium">Masuk sebagai <strong>{userEmail}</strong></p><M3Pressable type="button" pair="surface" onClick={signOut} className="min-h-10 px-space4 rounded-full flex items-center gap-space2"><SignOutDuotone className="w-5 h-5" aria-hidden="true"/>Keluar</M3Pressable></div>
      <div className="p-space4 rounded-l bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] text-bodyMedium">Pesanan anggota langsung masuk antrean cetak tanpa menunggu persetujuan operator. Status pembayaran tetap dicatat untuk verifikasi operator.</div>
      {error && <p role="alert" className="text-bodyMedium text-[var(--md-custom-color-error)]">{error}</p>}
      {orders.length===0 ? <div className="p-space6 rounded-lPlus bg-[var(--md-sys-color-surface-container-low)] text-bodyMedium text-center">Belum ada pesanan anggota. <Link className="text-[var(--md-sys-color-primary)] underline" href="/order">Buat pesanan</Link></div> : orders.map(order=><article key={order.id} className="p-space5 rounded-lPlus bg-[var(--md-sys-color-surface-container-low)] shadow-elevation-1 flex flex-col sm:flex-row sm:items-center justify-between gap-space4"><div><h2 className="text-titleMedium-emphasized">{order.pickupCode}</h2><p className="text-bodySmall text-[var(--md-sys-color-on-surface-variant)]">{new Date(order.created_at).toLocaleString('id-ID')} · {order.pages} halaman · {order.copies} salinan</p><p className="text-bodySmall">Pembayaran: <strong>{order.payment_status==='verified'?'Terverifikasi':order.payment_status==='rejected'?'Ditolak':'Menunggu verifikasi operator'}</strong></p></div><div className="flex items-center gap-space3"><span className="inline-flex items-center gap-space1 text-labelMedium"><CheckCircleDuotone className="w-5 h-5 text-[var(--md-custom-color-success)]" aria-hidden="true"/>{order.print_jobs?.[0]?.status ?? order.status}</span><Link href={`/track?id=${encodeURIComponent(order.pickupCode)}`} className="text-labelLarge text-[var(--md-sys-color-primary)] underline">Lacak</Link></div></article>)}
    </section>}
  </div>;
}
