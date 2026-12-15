'use client';

import React, { useState, useEffect, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { PrintableReceipt } from './printable-receipt';
import { ReceiptPrintFormat } from './receipt-format-utils';
import { getOrderReceiptAction } from '@/server/actions/payment';
import { ReceiptData } from '@/server/services/payment.service';

interface ReceiptModalProps {
  orderId: string;
  isOpen: boolean;
  onClose: () => void;
  defaultFormat?: ReceiptPrintFormat;
}

const emptySubscribe = () => () => {};
const PAGE_STYLE_ELEMENT_ID = 'wsnexa-receipt-print-page-style';

function getScopedPagePrintCss(format: ReceiptPrintFormat, thermalHeightMm = 200): string {
  if (format === 'a4_invoice') {
    return `
@media print {
  @page {
    size: A4 portrait;
    margin: 12mm;
  }
}
`;
  }

  const safeHeightMm = Math.max(80, Math.ceil(thermalHeightMm));
  return `
@media print {
  @page {
    size: 80mm ${safeHeightMm}mm;
    margin: 0mm;
  }
}
`;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  orderId,
  isOpen,
  onClose,
  defaultFormat = 'thermal_80mm',
}) => {
  const isClient = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const [printFormat, setPrintFormat] = useState<ReceiptPrintFormat>(defaultFormat);
  const [fetchedState, setFetchedState] = useState<{
    orderId: string;
    data: ReceiptData | null;
    error: string | null;
  } | null>(null);
  const [isPrinting, setIsPrinting] = useState(false);
  const previewContentRef = useRef<HTMLDivElement | null>(null);

  const loading = isOpen && Boolean(orderId) && fetchedState?.orderId !== orderId;
  const receiptData = fetchedState?.orderId === orderId ? fetchedState.data : null;
  const error = fetchedState?.orderId === orderId ? fetchedState.error : null;

  useEffect(() => {
    if (!isOpen || !orderId) return;

    let mounted = true;

    getOrderReceiptAction(orderId)
      .then((res) => {
        if (!mounted) return;
        if (res.success && res.data) {
          setFetchedState({ orderId, data: res.data, error: null });
        } else {
          setFetchedState({
            orderId,
            data: null,
            error: res.message || 'Failed to load receipt data',
          });
        }
      })
      .catch((err: unknown) => {
        if (!mounted) return;
        setFetchedState({
          orderId,
          data: null,
          error: err instanceof Error ? err.message : 'Failed to load receipt data',
        });
      });

    return () => {
      mounted = false;
    };
  }, [isOpen, orderId]);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // Scope @page geometry and body isolation flag while receipt modal is open
  useEffect(() => {
    if (!isClient || !isOpen) return;

    document.body.setAttribute('data-receipt-print-active', 'true');
    document.body.setAttribute('data-receipt-print-format', printFormat);

    const updatePageStyle = () => {
      let styleEl = document.getElementById(PAGE_STYLE_ELEMENT_ID) as HTMLStyleElement | null;
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = PAGE_STYLE_ELEMENT_ID;
        document.head.appendChild(styleEl);
      }

      let thermalHeightMm = 200;
      if (printFormat === 'thermal_80mm' && previewContentRef.current) {
        const thermalEl = previewContentRef.current.querySelector('[data-receipt-layout="thermal_80mm"]');
        const heightPx = thermalEl ? thermalEl.scrollHeight : previewContentRef.current.scrollHeight;
        if (heightPx > 0) {
          thermalHeightMm = Math.ceil((heightPx * 25.4) / 96) + 6;
        }
      }

      styleEl.textContent = getScopedPagePrintCss(printFormat, thermalHeightMm);
    };

    updatePageStyle();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && previewContentRef.current) {
      observer = new ResizeObserver(() => updatePageStyle());
      observer.observe(previewContentRef.current);
    }

    return () => {
      observer?.disconnect();
      document.body.removeAttribute('data-receipt-print-active');
      document.body.removeAttribute('data-receipt-print-format');
      const existing = document.getElementById(PAGE_STYLE_ELEMENT_ID);
      if (existing) existing.remove();
    };
  }, [isClient, isOpen, printFormat, receiptData]);

  // Ensure printing spinner resets after browser print dialog closes
  useEffect(() => {
    if (!isClient) return;
    const handleAfterPrint = () => setIsPrinting(false);
    window.addEventListener('afterprint', handleAfterPrint);
    return () => window.removeEventListener('afterprint', handleAfterPrint);
  }, [isClient]);

  if (!isOpen) return null;

  const handlePrint = () => {
    if (!receiptData || loading) return;
    if (printFormat === 'thermal_80mm' && previewContentRef.current) {
      const thermalEl = previewContentRef.current.querySelector('[data-receipt-layout="thermal_80mm"]');
      const heightPx = thermalEl ? thermalEl.scrollHeight : previewContentRef.current.scrollHeight;
      const styleEl = document.getElementById(PAGE_STYLE_ELEMENT_ID) as HTMLStyleElement | null;
      if (styleEl && heightPx > 0) {
        const thermalHeightMm = Math.ceil((heightPx * 25.4) / 96) + 6;
        styleEl.textContent = getScopedPagePrintCss('thermal_80mm', thermalHeightMm);
      }
    }
    setIsPrinting(true);
    requestAnimationFrame(() => {
      setTimeout(() => {
        try {
          window.print();
        } finally {
          setIsPrinting(false);
        }
      }, 80);
    });
  };

  return (
    <>
      {/* Screen Modal Overlay (never printed) */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Receipt and Invoice Preview"
        data-receipt-modal
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-4 backdrop-blur-xs animate-in fade-in print:hidden"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          className={`w-full rounded-2xl bg-white p-4 sm:p-6 shadow-2xl border border-zinc-200 space-y-4 max-h-[92vh] flex flex-col transition-all ${
            printFormat === 'a4_invoice' ? 'max-w-4xl' : 'max-w-md'
          }`}
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b border-zinc-100 pb-3 print:hidden">
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-zinc-950">Receipt &amp; Invoice Preview</h2>
              <p className="text-xs text-zinc-500">
                {printFormat === 'thermal_80mm'
                  ? '80mm POS thermal receipt format'
                  : 'Full-page A4 invoice format'}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label="Close receipt preview"
              onClick={onClose}
              className="shrink-0 min-h-[38px] min-w-[38px]"
            >
              ✕
            </Button>
          </div>

          {/* Print Format Selector */}
          <div
            role="tablist"
            aria-label="Select print format"
            className="grid grid-cols-2 gap-2 rounded-xl bg-zinc-100 p-1 border border-zinc-200 print:hidden"
          >
            <button
              type="button"
              role="tab"
              aria-selected={printFormat === 'thermal_80mm'}
              onClick={() => setPrintFormat('thermal_80mm')}
              className={`rounded-lg px-3 py-2 text-xs font-bold transition-all min-h-[40px] touch-manipulation ${
                printFormat === 'thermal_80mm'
                  ? 'bg-zinc-950 text-white shadow-xs'
                  : 'text-zinc-700 hover:bg-white/70 hover:text-zinc-950'
              }`}
            >
              🧾 80mm Thermal
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={printFormat === 'a4_invoice'}
              onClick={() => setPrintFormat('a4_invoice')}
              className={`rounded-lg px-3 py-2 text-xs font-bold transition-all min-h-[40px] touch-manipulation ${
                printFormat === 'a4_invoice'
                  ? 'bg-zinc-950 text-white shadow-xs'
                  : 'text-zinc-700 hover:bg-white/70 hover:text-zinc-950'
              }`}
            >
              📄 A4 Invoice
            </button>
          </div>

          {/* Preview Content Body */}
          <div className="flex-1 overflow-auto border border-zinc-200 rounded-xl p-3 sm:p-4 bg-zinc-100/80 print:hidden">
            {loading && (
              <div className="py-12 text-center text-xs font-bold text-zinc-500">
                Loading receipt data...
              </div>
            )}

            {error && (
              <div className="py-8 text-center text-xs font-semibold text-red-600 space-y-2">
                <p>⚠️ {error}</p>
              </div>
            )}

            {!loading && !error && receiptData && (
              <div
                ref={previewContentRef}
                className={printFormat === 'a4_invoice' ? 'min-w-[640px] sm:min-w-0' : ''}
              >
                <PrintableReceipt data={receiptData} format={printFormat} mode="preview" />
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex gap-2 pt-2 border-t border-zinc-100 print:hidden">
            <Button
              type="button"
              variant="outline"
              className="flex-1 min-h-[44px] touch-manipulation active:scale-[0.98] transition-all"
              onClick={onClose}
            >
              Close
            </Button>
            <Button
              type="button"
              className="flex-1 font-bold bg-zinc-950 hover:bg-zinc-800 text-white min-h-[44px] touch-manipulation active:scale-[0.98] transition-all shadow-xs"
              onClick={handlePrint}
              disabled={loading || !receiptData || isPrinting}
              aria-busy={isPrinting}
            >
              {isPrinting ? (
                <span className="flex items-center justify-center gap-1.5">
                  <span className="animate-spin inline-block">🖨️</span>
                  <span>Opening Print Dialog...</span>
                </span>
              ) : (
                '🖨️ Print Receipt'
              )}
            </Button>
          </div>
        </div>
      </div>

      {/* Isolated Print Root (rendered directly under document.body via Portal) */}
      {isClient &&
        !loading &&
        !error &&
        receiptData &&
        createPortal(
          <div
            id="wsnexa-receipt-print-root"
            data-print-format={printFormat}
            className="hidden print:block"
          >
            <PrintableReceipt data={receiptData} format={printFormat} mode="print" />
          </div>,
          document.body
        )}
    </>
  );
};
