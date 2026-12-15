'use client';

import React from 'react';
import { ReceiptData } from '@/server/services/payment.service';
import { ReceiptPrintFormat } from './receipt-format-utils';
import { ThermalReceipt80mm } from './thermal-receipt-80mm';
import { InvoiceA4 } from './invoice-a4';

interface PrintableReceiptProps {
  data: ReceiptData;
  format?: ReceiptPrintFormat;
  mode?: 'preview' | 'print';
}

export const PrintableReceipt: React.FC<PrintableReceiptProps> = ({
  data,
  format = 'thermal_80mm',
  mode = 'preview',
}) => {
  if (format === 'a4_invoice') {
    return <InvoiceA4 data={data} mode={mode} />;
  }

  return <ThermalReceipt80mm data={data} mode={mode} />;
};
