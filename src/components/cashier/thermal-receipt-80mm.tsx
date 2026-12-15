'use client';

import React from 'react';
import { formatCurrency } from '@/features/cart/cart-calculations';
import { ReceiptData } from '@/server/services/payment.service';
import { formatBusinessDateTime, formatBusinessTime } from '@/lib/utils/date';
import {
  formatBranchAddressLines,
  formatPaymentMethodLabel,
  formatStatusLabel,
  getBranchContactDetails,
  getItemQuantityState,
} from './receipt-format-utils';

interface ThermalReceipt80mmProps {
  data: ReceiptData;
  mode?: 'preview' | 'print';
}

export const ThermalReceipt80mm: React.FC<ThermalReceipt80mmProps> = ({
  data,
  mode = 'preview',
}) => {
  const { business, branch, order, items, payments } = data;
  const timezone = branch.timezone || business.timezone || 'UTC';
  const formattedDate = formatBusinessDateTime(order.created_at, timezone);
  const addressLines = formatBranchAddressLines(branch);
  const contact = getBranchContactDetails(branch, business);
  const isCancelledOrder = order.status === 'cancelled';

  return (
    <article
      data-receipt-layout="thermal_80mm"
      className={`receipt-thermal-80mm w-[80mm] max-w-[80mm] box-border mx-auto bg-white text-zinc-950 font-mono text-[11px] leading-[1.35] ${
        mode === 'preview'
          ? 'p-[4mm] border border-zinc-200 shadow-xs rounded-md'
          : 'p-[3.5mm_4mm] border-0 shadow-none'
      }`}
    >
      {/* Business & Branch Header */}
      <div className="receipt-block text-center space-y-0.5 border-b border-dashed border-zinc-400 pb-2.5 mb-2.5">
        <h2 className="text-[14px] font-black uppercase tracking-wider break-words leading-tight">
          {business.name}
        </h2>
        <p className="text-[11px] font-bold break-words">
          {branch.name}
          {branch.code ? ` (${branch.code})` : ''}
        </p>
        {addressLines.map((line, idx) => (
          <p key={idx} className="text-[10px] text-zinc-800 break-words leading-snug">
            {line}
          </p>
        ))}
        {contact.phone && (
          <p className="text-[10px] text-zinc-800 break-words">Tel: {contact.phone}</p>
        )}
        {contact.email && (
          <p className="text-[10px] text-zinc-700 break-all">{contact.email}</p>
        )}
        <p className="text-[10px] font-bold text-zinc-700 uppercase pt-1 tracking-wide">
          {isCancelledOrder ? '*** ORDER CANCELLED ***' : '*** OFFICIAL RECEIPT ***'}
        </p>
      </div>

      {/* Order Metadata */}
      <section className="receipt-block space-y-0.5 border-b border-dashed border-zinc-400 pb-2 mb-2 text-[10.5px]">
        <div className="flex justify-between gap-2 font-bold">
          <span className="shrink-0">Order #:</span>
          <span className="text-right break-all">{order.order_number_formatted}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="shrink-0">Date:</span>
          <span className="text-right">{formattedDate}</span>
        </div>
        {order.table_name && (
          <div className="flex justify-between gap-2 font-bold">
            <span className="shrink-0">Table:</span>
            <span className="text-right break-words">
              {order.table_name}
              {order.table_code ? ` (${order.table_code})` : ''}
            </span>
          </div>
        )}
        {order.guest_name && (
          <div className="flex justify-between gap-2">
            <span className="shrink-0">Guest:</span>
            <span className="text-right break-words">{order.guest_name}</span>
          </div>
        )}
        {order.guest_phone && (
          <div className="flex justify-between gap-2">
            <span className="shrink-0">Phone:</span>
            <span className="text-right break-all">{order.guest_phone}</span>
          </div>
        )}
        <div className="flex justify-between gap-2">
          <span className="shrink-0">Payment:</span>
          <span className="text-right font-semibold">
            {formatStatusLabel(order.payment_status)}
            {order.payment_method ? ` (${formatPaymentMethodLabel(order.payment_method)})` : ''}
          </span>
        </div>
      </section>

      {/* Itemized Products */}
      <section className="border-b border-dashed border-zinc-400 pb-2 mb-2">
        <div className="flex justify-between items-baseline border-b border-zinc-400 pb-1 mb-1 text-[9.5px] font-bold uppercase text-zinc-700">
          <span>Item / Qty × Unit</span>
          <span className="text-right shrink-0">Total</span>
        </div>

        <div className="divide-y divide-dotted divide-zinc-300">
          {items.map((item) => {
            const { orderedQty, cancelledQty, activeQty, isCancelled, isPartiallyCancelled } =
              getItemQuantityState(item);

            return (
              <div key={item.id} className="receipt-item py-1.5">
                <div
                  className={`text-[11px] font-bold break-words whitespace-normal leading-snug ${
                    isCancelled ? 'line-through text-zinc-500' : 'text-zinc-950'
                  }`}
                >
                  {item.name}
                  {isCancelled && (
                    <span className="ml-1 inline-block text-[9px] uppercase font-bold no-underline text-zinc-700">
                      [CANCELLED]
                    </span>
                  )}
                  {isPartiallyCancelled && (
                    <span className="ml-1 inline-block text-[9px] font-normal text-zinc-700">
                      ({cancelledQty} cancelled)
                    </span>
                  )}
                </div>

                {item.modifiers.map((mod, idx) => (
                  <div key={idx} className="pl-2 text-[9.5px] text-zinc-700 break-words leading-snug">
                    + {mod.option_name}
                    {mod.additional_price_cents > 0
                      ? ` (${formatCurrency(mod.additional_price_cents, order.currency)})`
                      : ''}
                  </div>
                ))}

                {item.special_instructions && (
                  <div className="pl-2 text-[9.5px] italic text-zinc-600 break-words leading-snug">
                    Note: {item.special_instructions}
                  </div>
                )}

                <div
                  className={`flex items-baseline justify-between gap-2 mt-0.5 text-[10px] tabular-nums ${
                    isCancelled ? 'line-through text-zinc-500' : 'text-zinc-900'
                  }`}
                >
                  <span className="pl-2 whitespace-nowrap">
                    {isPartiallyCancelled
                      ? `${activeQty}/${orderedQty} × ${formatCurrency(item.unit_price_cents, order.currency)}`
                      : `${orderedQty} × ${formatCurrency(item.unit_price_cents, order.currency)}`}
                  </span>
                  <span className="font-bold text-[11px] text-right whitespace-nowrap shrink-0">
                    {formatCurrency(item.line_subtotal_cents, order.currency)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Totals Summary */}
      <section className="receipt-block space-y-1 text-[10.5px] border-b border-dashed border-zinc-400 pb-2 mb-2 tabular-nums">
        <div className="flex justify-between gap-2">
          <span>Subtotal:</span>
          <span className="whitespace-nowrap">{formatCurrency(order.subtotal_cents, order.currency)}</span>
        </div>
        {(order.discount_cents ?? 0) > 0 && (
          <div className="flex justify-between gap-2 font-bold text-zinc-950">
            <span className="break-words">
              Discount ({order.reward_title_snapshot || 'Reward'}):
            </span>
            <span className="whitespace-nowrap">
              -{formatCurrency(order.discount_cents || 0, order.currency)}
            </span>
          </div>
        )}
        {(order.reward_points_redeemed_snapshot ?? 0) > 0 && (
          <div className="flex justify-between gap-2 text-zinc-700 text-[10px]">
            <span>Points Redeemed:</span>
            <span className="whitespace-nowrap">{order.reward_points_redeemed_snapshot} pts</span>
          </div>
        )}
        {order.tax_cents > 0 && (
          <div className="flex justify-between gap-2 text-zinc-800">
            <span>Tax:</span>
            <span className="whitespace-nowrap">{formatCurrency(order.tax_cents, order.currency)}</span>
          </div>
        )}
        {order.service_charge_cents > 0 && (
          <div className="flex justify-between gap-2 text-zinc-800">
            <span>Service Charge:</span>
            <span className="whitespace-nowrap">{formatCurrency(order.service_charge_cents, order.currency)}</span>
          </div>
        )}
        <div className="flex justify-between gap-2 text-[13px] font-black border-t border-zinc-950 pt-1">
          <span>TOTAL:</span>
          <span className="whitespace-nowrap">{formatCurrency(order.total_cents, order.currency)}</span>
        </div>
      </section>

      {/* Payment Breakdown */}
      <section className="receipt-block space-y-1.5 text-[10.5px] border-b border-dashed border-zinc-400 pb-2 mb-2 tabular-nums">
        <span className="font-bold text-[9.5px] uppercase tracking-wider text-zinc-600 block">
          Payment Breakdown ({payments.length} {payments.length === 1 ? 'transaction' : 'transactions'})
        </span>

        {payments.length === 0 ? (
          <p className="text-zinc-600 italic text-[10px]">No payments recorded</p>
        ) : (
          <div className="space-y-1">
            {payments.map((p, idx) => {
              const pTime = p.paid_at || p.created_at
                ? formatBusinessTime(p.paid_at || p.created_at, timezone)
                : '';

              return (
                <div
                  key={p.id || idx}
                  className="receipt-item border-b border-dotted border-zinc-200 pb-1 last:border-0 last:pb-0"
                >
                  <div className="flex justify-between gap-2 font-bold">
                    <span className="break-words">
                      #{idx + 1} {formatPaymentMethodLabel(p.payment_method)}
                      {p.payment_status && p.payment_status !== 'completed'
                        ? ` [${p.payment_status.toUpperCase()}]`
                        : ''}
                      :
                    </span>
                    <span className="whitespace-nowrap shrink-0">
                      {formatCurrency(p.amount_cents, order.currency)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 text-[9.5px] text-zinc-600">
                    <span className="break-all">
                      Ref: {p.payment_reference || p.id.slice(0, 8)}
                    </span>
                    <span className="text-right shrink-0">
                      {pTime}
                      {p.cashier_name ? ` • ${p.cashier_name}` : ''}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex justify-between gap-2 font-bold border-t border-zinc-300 pt-1">
          <span>Total Paid:</span>
          <span className="whitespace-nowrap">{formatCurrency(order.paid_cents, order.currency)}</span>
        </div>
        <div className="flex justify-between gap-2 font-black text-[12px]">
          <span>Balance Due:</span>
          <span className="whitespace-nowrap">
            {formatCurrency(order.balance_due_cents, order.currency)}
          </span>
        </div>
      </section>

      {/* Footer */}
      <div className="receipt-block text-center text-[9.5px] text-zinc-600 space-y-0.5 pt-0.5">
        <p className="font-bold uppercase text-zinc-900">Thank you for your visit!</p>
        <p>Powered by WSNexa OS</p>
      </div>
    </article>
  );
};
