'use client';

import React, { useEffect, useRef } from 'react';
import { Download, Printer, X } from 'lucide-react';
import type { GeneratedPdfResult } from '@/lib/examUtils';

interface PdfPreviewModalProps {
  pdf: GeneratedPdfResult | null;
  onClose: () => void;
}

export function PdfPreviewModal({ pdf, onClose }: PdfPreviewModalProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    const currentUrl = pdf?.blobUrl;
    return () => {
      if (currentUrl) {
        URL.revokeObjectURL(currentUrl);
      }
    };
  }, [pdf?.blobUrl]);

  if (!pdf) return null;

  const handlePrint = () => {
    try {
      iframeRef.current?.contentWindow?.focus();
      iframeRef.current?.contentWindow?.print();
    } catch {
      // Fallback: user can still click Unduh File PDF directly
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="max-w-4xl w-full bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
          <div>
            <h3 className="text-base font-bold text-slate-900">{pdf.title}</h3>
            <p className="text-xs text-slate-500 font-mono truncate max-w-md">{pdf.fileName}</p>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={pdf.blobUrl}
              download={pdf.fileName}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Unduh PDF
            </a>
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Cetak
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 cursor-pointer"
              aria-label="Tutup pratinjau PDF"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 bg-slate-100 min-h-[420px]">
          <iframe
            ref={iframeRef}
            src={pdf.blobUrl}
            title={pdf.title}
            className="w-full h-[68vh] border-0"
          />
        </div>
      </div>
    </div>
  );
}
