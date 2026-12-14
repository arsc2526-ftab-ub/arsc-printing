'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { COPY_PAGES } from '@/lib/copy';
import { createClient } from '@/lib/supabase/client';
import { M3Pressable } from '@/components/m3';
import { UserCircleDuotone, WarningCircleDuotone } from '@/components/icons';

function isSupabaseConfigured() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return Boolean(url && key && !url.includes('placeholder') && !key.includes('placeholder'));
}

export default function AdminLogin() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [formData, setFormData] = useState({
    email: '',
    password: '',
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    if (!isSupabaseConfigured()) {
      setError('Konfigurasi autentikasi belum tersedia.');
      setLoading(false);
      return;
    }

    try {
      const supabase = createClient();
      const { data, error: authError } = await supabase.auth.signInWithPassword({
        email: formData.email.trim(),
        password: formData.password,
      });

      if (authError) throw authError;

      if (data.user) {
        router.push('/admin');
        router.refresh();
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal masuk ke portal admin.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="page-padding py-12 sm:py-20 max-w-md mx-auto">
      <div className="rounded-lPlus bg-[var(--md-sys-color-surface-container-low)] p-space6 sm:p-space8 shadow-elevation-1 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-m bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] flex items-center justify-center mx-auto">
            <UserCircleDuotone className="h-6 w-6" aria-hidden={true} />
          </div>
          <h1 className="text-headlineSmall-emphasized font-display text-[var(--md-sys-color-on-surface)]">
            {COPY_PAGES.login.text001}
          </h1>
          <p className="text-bodyMedium text-[var(--md-sys-color-on-surface-variant)]">
            {COPY_PAGES.login.text002}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-space4">
          <div>
            <label htmlFor="email" className="block text-labelLarge mb-space2">
              Alamat Email Operator
            </label>
            <div className="relative">
              <input
                id="email"
                type="email"
                required
                autoComplete="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                placeholder="petugas@arsc.ub.ac.id"
                className="w-full h-12 pl-10 pr-3 text-bodyMedium rounded-m border border-[var(--md-sys-color-outline)] bg-[var(--md-sys-color-surface)] text-[var(--md-sys-color-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-sys-color-primary)]"
              />
              <UserCircleDuotone
                className="absolute left-3 top-3.5 h-5 w-5 text-[var(--md-sys-color-on-surface-variant)] pointer-events-none"
                aria-hidden={true}
              />
            </div>
          </div>

          <div>
            <label htmlFor="password" className="block text-labelLarge mb-space2">
              Kata Sandi
            </label>
            <input
              id="password"
              type="password"
              required
              autoComplete="current-password"
              value={formData.password}
              onChange={(e) => setFormData({ ...formData, password: e.target.value })}
              placeholder="••••••••"
              className="w-full h-12 px-4 text-bodyMedium rounded-m border border-[var(--md-sys-color-outline)] bg-[var(--md-sys-color-surface)] text-[var(--md-sys-color-on-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--md-sys-color-primary)]"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="p-space3 bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] rounded-m text-bodySmall flex items-center gap-space2"
            >
              <WarningCircleDuotone className="h-4 w-4 shrink-0" aria-hidden={true} />
              <span>{error}</span>
            </div>
          )}

          <M3Pressable
            type="submit"
            pair="primary"
            disabled={loading}
            className="w-full min-h-12 rounded-full text-labelLarge-emphasized bg-[var(--md-sys-color-primary)] hover:opacity-90 text-[var(--md-sys-color-on-primary)] shadow-elevation-1"
          >
            {loading ? 'Memverifikasi…' : 'Masuk ke Dashboard'}
          </M3Pressable>
        </form>
      </div>
    </div>
  );
}
