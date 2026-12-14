import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const badgeConfig: Record<string, { label: string; className: string }> = {
  pending_verification: {
    label: 'Menunggu Verifikasi Bayar',
    className:
      'bg-[var(--md-custom-color-warning-container)] text-[var(--md-custom-color-on-warning-container)] border-transparent',
  },
  queued: {
    label: 'Antrean Anggota',
    className:
      'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] border-transparent',
  },
  approved: {
    label: 'Disetujui Admin (Siap Antre)',
    className:
      'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] border-transparent',
  },
  ready: {
    label: 'Siap Diambil Worker',
    className:
      'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] border-transparent',
  },
  claimed: {
    label: 'Diproses Worker',
    className:
      'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] border-transparent',
  },
  submitted: {
    label: 'Terkirim ke Printer',
    className:
      'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] border-transparent',
  },
  backend_completed: {
    label: 'Menunggu Pemeriksaan Hasil',
    className:
      'bg-[var(--md-custom-color-warning-container)] text-[var(--md-custom-color-on-warning-container)] border-transparent font-medium',
  },
  delivered: {
    label: 'Sudah Diserahkan',
    className:
      'bg-[var(--md-custom-color-success-container)] text-[var(--md-custom-color-on-success-container)] border-transparent font-medium',
  },
  needs_reconciliation: {
    label: 'Perlu Pemeriksaan Petugas',
    className:
      'bg-[var(--md-custom-color-warning-container)] text-[var(--md-custom-color-on-warning-container)] border-transparent font-medium',
  },
  failed: {
    label: 'Proses Terhenti',
    className:
      'bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] border-transparent',
  },
  cancelled: {
    label: 'Pesanan Dibatalkan',
    className:
      'bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)] border-[var(--md-sys-color-outline-variant)]',
  },
  pending: {
    label: 'Data Lama (Perlu Review)',
    className:
      'bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)] border-[var(--md-sys-color-outline-variant)]',
  },
  printing: {
    label: 'Status Lama (Belum Terbukti)',
    className:
      'bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)] border-[var(--md-sys-color-outline-variant)]',
  },
  completed: {
    label: 'Status Lama (Belum Terbukti)',
    className:
      'bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)] border-[var(--md-sys-color-outline-variant)]',
  },
};

export default function StatusBadge({
  status,
  className,
}: {
  status?: string | null;
  className?: string;
}) {
  const config = badgeConfig[status ?? ''] ?? {
    label: 'Status Tidak Diketahui',
    className:
      'bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)] border-[var(--md-sys-color-outline-variant)]',
  };

  return (
    <Badge
      variant="outline"
      className={cn(
        'font-normal text-xs px-2.5 py-0.5 rounded-full border transition-colors inline-flex items-center gap-1.5',
        config.className,
        className
      )}
    >
      <span className="w-1.5 h-1.5 rounded-full bg-current opacity-70" />
      {config.label}
    </Badge>
  );
}
