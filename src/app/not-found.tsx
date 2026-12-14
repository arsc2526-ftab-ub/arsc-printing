'use client';

import Link from 'next/link';
import { motion, useReducedMotion } from 'framer-motion';
import { m3Transition } from '@/lib/motion';
import { getM3LayerVars, M3StateLayer } from '@/components/m3';
import { HouseDuotone, WarningCircleDuotone } from '@/components/icons';

export default function NotFound() {
  const reduced = useReducedMotion() === true;

  return (
    <div className="max-w-[720px] mx-auto page-padding py-16 md:py-24 flex items-center justify-center min-h-[60vh]">
      <div className="w-full rounded-lPlus bg-[var(--md-sys-color-surface-container-low)] p-space6 md:p-space8 text-center space-y-space5 shadow-elevation-1">
        <motion.div
          initial={reduced ? { opacity: 1 } : { scale: 0.9, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={m3Transition('spatialDefault', reduced)}
          className="mx-auto w-16 h-16 rounded-l bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)] flex items-center justify-center"
        >
          <WarningCircleDuotone className="w-8 h-8" aria-hidden={true} />
        </motion.div>

        <div className="space-y-space2">
          <p className="text-labelLarge font-code text-[var(--md-sys-color-primary)]">404</p>
          <h1 className="text-headlineMedium-emphasized font-display text-[var(--md-sys-color-on-surface)]">
            Halaman tidak ditemukan
          </h1>
          <p className="text-bodyLarge text-[var(--md-sys-color-on-surface-variant)] max-w-[42ch] mx-auto">
            Tautan yang kamu buka tidak tersedia atau sudah dipindahkan.
          </p>
        </div>

        <div className="pt-space2 flex justify-center">
          <Link
            href="/"
            style={getM3LayerVars('primary')}
            className="m3-control h-12 px-6 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-labelLarge-emphasized inline-flex items-center justify-center gap-space2"
          >
            <M3StateLayer />
            <HouseDuotone className="w-5 h-5" aria-hidden={true} />
            <span>Kembali ke Beranda</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
