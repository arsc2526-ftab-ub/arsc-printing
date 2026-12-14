'use client';

import * as React from 'react';
import { usePathname, useRouter } from 'next/navigation';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  FileTextDuotone,
  ReceiptDuotone,
  PrinterDuotone,
  ListDuotone,
  SignOutDuotone,
  XCircleDuotone,
} from '@/components/icons';
import { M3Pressable, m3Toast } from '@/components/m3';
import { COPY_TOASTS } from '@/lib/copy';
import { createClient } from '@/lib/supabase/client';

export type AdminTab = 'orders' | 'summary' | 'workers';

const ADMIN_SECTIONS: ReadonlyArray<{
  tab: AdminTab;
  label: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
}> = [
  { tab: 'orders', label: 'Pesanan', icon: FileTextDuotone },
  { tab: 'summary', label: 'Rekap', icon: ReceiptDuotone },
  { tab: 'workers', label: 'Perangkat', icon: PrinterDuotone },
];

interface AdminTabContextValue {
  activeTab: AdminTab;
  setActiveTab: (tab: AdminTab) => void;
}

const AdminTabContext = React.createContext<AdminTabContextValue>({
  activeTab: 'orders',
  setActiveTab: () => {},
});

export function useAdminTab() {
  return React.useContext(AdminTabContext);
}

function resolveTabFromLocation(): AdminTab {
  if (typeof window === 'undefined') return 'orders';
  const params = new URLSearchParams(window.location.search);
  const queryTab = params.get('tab');
  if (queryTab === 'orders' || queryTab === 'summary' || queryTab === 'workers') {
    return queryTab;
  }
  const hash = window.location.hash.replace('#', '');
  if (hash === 'orders' || hash === 'summary' || hash === 'workers') {
    return hash;
  }
  return 'orders';
}

export interface AdminShellProps {
  children: React.ReactNode;
  onLogout?: () => Promise<void> | void;
}

export function AdminShell({ children, onLogout }: AdminShellProps) {
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [mounted, setMounted] = React.useState(false);
  const [signingOut, setSigningOut] = React.useState(false);
  const [activeTab, setActiveTabState] = React.useState<AdminTab>('orders');
  const pathname = usePathname();
  const router = useRouter();
  const isLogin = pathname === '/admin/login';

  React.useEffect(() => {
    setMounted(true);
    setActiveTabState(resolveTabFromLocation());
  }, []);

  const setActiveTab = React.useCallback((tab: AdminTab) => {
    setActiveTabState(tab);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', tab);
      url.hash = '';
      window.history.replaceState(null, '', url.pathname + url.search);
    }
  }, []);

  const handleLogout = React.useCallback(async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      if (onLogout) {
        await onLogout();
      } else {
        const supabase = createClient();
        await supabase.auth.signOut();
      }
      m3Toast.success(COPY_TOASTS.logoutSuccess);
      router.push('/admin/login');
      router.refresh();
    } catch {
      m3Toast.error(COPY_TOASTS.genericActionFailed);
    } finally {
      setSigningOut(false);
    }
  }, [onLogout, router, signingOut]);

  if (isLogin) return <div className="min-h-[calc(100dvh-64px)]">{children}</div>;

  return (
    <AdminTabContext.Provider value={{ activeTab, setActiveTab }}>
      <div className="min-h-[calc(100dvh-64px)] flex flex-col xl:flex-row">
        {/* Desktop Admin Rail >= 1200px */}
        <aside
          aria-label="Navigasi petugas"
          className="hidden xl:flex xl:sticky xl:top-16 xl:self-start xl:h-[calc(100dvh-64px)] flex-col items-center justify-between w-[88px] shrink-0 bg-[var(--md-sys-color-surface-container)] border-r border-[var(--md-sys-color-outline-variant)]/40 py-space4"
        >
          <nav aria-label="Menu utama petugas" className="flex flex-col items-center gap-space3 w-full px-2">
            {ADMIN_SECTIONS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.tab;
              return (
                <button
                  key={item.tab}
                  type="button"
                  onClick={() => setActiveTab(item.tab)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-16 min-h-[64px] rounded-m flex flex-col items-center justify-center gap-1 text-labelMedium transition-colors ${
                    isActive
                      ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] font-bold'
                      : 'text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-on-surface)]/8'
                  }`}
                >
                  <Icon className="w-6 h-6" aria-hidden={true} />
                  <span className="text-[11px]">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <M3Pressable
            type="button"
            pair="surface"
            onClick={() => void handleLogout()}
            disabled={signingOut}
            aria-label="Keluar"
            className="w-16 min-h-[64px] rounded-m flex flex-col items-center justify-center gap-1 text-labelMedium"
          >
            <SignOutDuotone className="w-6 h-6" aria-hidden={true} />
            <span className="text-[11px]">{signingOut ? 'Keluar…' : 'Keluar'}</span>
          </M3Pressable>
        </aside>

        {/* Mobile / Tablet < 1200px Drawer Trigger + Quick Tab Bar */}
        <div className="xl:hidden flex items-center justify-between gap-space2 page-padding py-space2 bg-[var(--md-sys-color-surface-container-low)] border-b border-[var(--md-sys-color-outline-variant)]/40">
          {mounted ? (
            <DialogPrimitive.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
              <DialogPrimitive.Trigger asChild>
                <M3Pressable
                  type="button"
                  pair="surface"
                  data-testid="admin-drawer-trigger"
                  aria-label="Buka menu petugas"
                  className="min-h-[48px] px-space3 rounded-full flex items-center gap-space2 text-labelLarge"
                >
                  <ListDuotone className="w-6 h-6" aria-hidden={true} />
                  <span>Menu petugas</span>
                </M3Pressable>
              </DialogPrimitive.Trigger>
              <DialogPrimitive.Portal>
                <DialogPrimitive.Overlay className="m3-scrim" />
                <DialogPrimitive.Content
                  aria-label="Menu petugas"
                  className="fixed inset-y-0 left-0 z-[70] w-[min(320px,calc(100vw-32px))] bg-[var(--md-sys-color-surface-container)] text-[var(--md-sys-color-on-surface)] p-space4 shadow-elevation-3 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between mb-space4">
                      <DialogPrimitive.Title className="text-titleMedium-emphasized">
                        Menu petugas
                      </DialogPrimitive.Title>
                      <DialogPrimitive.Close asChild>
                        <M3Pressable
                          type="button"
                          pair="surface"
                          aria-label="Tutup menu"
                          className="w-12 h-12 rounded-full flex items-center justify-center"
                        >
                          <XCircleDuotone className="w-6 h-6" aria-hidden={true} />
                        </M3Pressable>
                      </DialogPrimitive.Close>
                    </div>
                    <nav aria-label="Menu utama petugas" className="flex flex-col gap-space2">
                      {ADMIN_SECTIONS.map((item) => {
                        const Icon = item.icon;
                        const isActive = activeTab === item.tab;
                        return (
                          <button
                            key={item.tab}
                            type="button"
                            onClick={() => {
                              setActiveTab(item.tab);
                              setDrawerOpen(false);
                            }}
                            aria-current={isActive ? 'page' : undefined}
                            className={`min-h-[48px] px-space4 rounded-full flex items-center gap-space3 text-labelLarge text-left transition-colors ${
                              isActive
                                ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] font-bold'
                                : 'text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-on-surface)]/8'
                            }`}
                          >
                            <Icon className="w-6 h-6" aria-hidden={true} />
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                    </nav>
                  </div>

                  <M3Pressable
                    type="button"
                    pair="surface"
                    disabled={signingOut}
                    onClick={() => {
                      setDrawerOpen(false);
                      void handleLogout();
                    }}
                    className="min-h-[48px] px-space4 rounded-full flex items-center gap-space3 text-labelLarge"
                  >
                    <SignOutDuotone className="w-6 h-6" aria-hidden={true} />
                    <span>{signingOut ? 'Keluar…' : 'Keluar'}</span>
                  </M3Pressable>
                </DialogPrimitive.Content>
              </DialogPrimitive.Portal>
            </DialogPrimitive.Root>
          ) : (
            <M3Pressable
              type="button"
              pair="surface"
              data-testid="admin-drawer-trigger"
              aria-label="Buka menu petugas"
              className="min-h-[48px] px-space3 rounded-full flex items-center gap-space2 text-labelLarge"
            >
              <ListDuotone className="w-6 h-6" aria-hidden={true} />
              <span>Menu petugas</span>
            </M3Pressable>
          )}

          <div className="flex items-center gap-1 overflow-x-auto">
            {ADMIN_SECTIONS.map((item) => {
              const isActive = activeTab === item.tab;
              return (
                <button
                  key={item.tab}
                  type="button"
                  onClick={() => setActiveTab(item.tab)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`min-h-[40px] px-3 rounded-full text-labelMedium whitespace-nowrap transition-colors ${
                    isActive
                      ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] font-semibold'
                      : 'text-[var(--md-sys-color-on-surface-variant)]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex-1 min-w-0">{children}</div>
      </div>
    </AdminTabContext.Provider>
  );
}
