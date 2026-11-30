'use client';

import { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';

GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

export default function PdfCanvas({ fileUrl, page, width }: {
  fileUrl: string;
  page: number;
  width: number;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const container = slot.current;
    if (!container) return;
    const task = getDocument({ url: fileUrl, isEvalSupported: false });
    const canvas = document.createElement('canvas');
    canvas.className = 'block w-full bg-white';
    let disposed = false;

    void (async () => {
      const pdf = await task.promise;
      const source = await pdf.getPage(page);
      if (disposed) return;
      const viewport = source.getViewport({ scale: width / source.getViewport({ scale: 1 }).width });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await source.render({ canvas, viewport }).promise;
      if (disposed) return;
      container.replaceChildren(canvas);
      setReady(true);
    })().catch(() => { if (!disposed) setFailed(true); });

    return () => {
      disposed = true;
      canvas.remove();
      void task.destroy().catch(() => {});
    };
  }, [fileUrl, page, width]);

  return (
    <>
      {!ready && <p role="status" className="p-3">{failed ? 'Halaman PDF tidak dapat ditampilkan.' : 'Memuat halaman PDF…'}</p>}
      <div ref={slot} role="img" aria-label={'Halaman PDF ' + page} hidden={!ready} />
    </>
  );
}
