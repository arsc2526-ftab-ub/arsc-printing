'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';

const PdfPage = dynamic(() => import('./PdfCanvas'), {
  ssr: false,
  loading: () => <p role="status">Menyiapkan pratinjau…</p>,
});

interface Props {
  fileUrl: string;
  actualPages: number;
  sheets: number;
}

export default function LivePDFPreview({ fileUrl, actualPages, sheets }: Props) {
  const [page, setPage] = useState(1);
  const [width, setWidth] = useState(0);
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!panel) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(panel);
    return () => observer.disconnect();
  }, [panel]);

  return (
    <section aria-label="Pratinjau PDF" className="space-y-3 rounded-l border border-[var(--md-sys-color-outline-variant)] bg-[var(--md-sys-color-surface-container-low)] p-4">
      <div>
        <h2 className="text-titleMedium-emphasized">Pratinjau PDF</h2>
        <p className="text-bodySmall text-[var(--md-sys-color-on-surface-variant)]">
          {actualPages} halaman dokumen · {sheets} lembar cetak. Gambar menampilkan halaman PDF asli.
        </p>
      </div>
      <div ref={setPanel} className="mx-auto w-full max-w-[480px] overflow-hidden rounded-m shadow-elevation-1">
        {width > 0 && <PdfPage key={page + ":" + width} fileUrl={fileUrl} page={page} width={width} />}
      </div>
      {actualPages > 1 && (
        <div className="flex flex-wrap items-center justify-center gap-2 text-labelLarge">
          <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)} className="min-h-12 rounded-full border px-3 disabled:opacity-40">Sebelumnya</button>
          <span aria-live="polite">{page} / {actualPages}</span>
          <button type="button" disabled={page === actualPages} onClick={() => setPage(page + 1)} className="min-h-12 rounded-full border px-3 disabled:opacity-40">Berikutnya</button>
        </div>
      )}
    </section>
  );
}
