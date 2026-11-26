'use client';

import { useEffect } from 'react';

export function Modal({
  title,
  children,
  onClose,
  tone = 'default',
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
  tone?: 'default' | 'warning' | 'danger';
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const accent =
    tone === 'danger'
      ? 'border-red-500/50'
      : tone === 'warning'
        ? 'border-amber-400/50'
        : 'border-line';
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`card w-full max-w-md border ${accent} p-5 shadow-2xl`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 className="mb-3 text-base font-semibold">{title}</h2>
        {children}
      </div>
    </div>
  );
}
