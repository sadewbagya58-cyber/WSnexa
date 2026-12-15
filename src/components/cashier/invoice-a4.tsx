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

interface InvoiceA4Props {
  data: ReceiptData;
  mode?: 'preview' | 'print';
}

export const InvoiceA4: React.FC<InvoiceA4Props> = ({
  data,
  mode = 'preview',
}) => {
  const { business, branch, order, items, payments } = data;
  const timezone = branch.timezone || business.timezone || 'UTC';
  const formattedDate = formatBusinessDateTime(order.created_at, timezone);
  const addressLines = formatBranchAddressLines(branch);
  const contact = getBranchContactDetails(branch, business);

  const paymentBadgeClass =
    order.payment_status === 'paid'
      ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
      : order.payment_status === 'partially_paid'
      ? 'border-amber-300 bg-amber-50 text-amber-900'
      : 'border-zinc-300 bg-zinc-100 text-zinc-900';

  return (
    <article
      data-receipt-layout="a4_invoice"
      className={`receipt-a4-invoice w-full max-w-[210mm] box-border mx-auto bg-white text-zinc-950 font-sans text-xs leading-relaxed ${
        mode === 'preview'
          ? 'min-h-[260mm] p-6 sm:p-10 border border-zinc-200 shadow-xs rounded-lg'
          : 'p-0 border-0 shadow-none'
      }`}
    >
      {/* Invoice Header */}
      <div className="receipt-block flex flex-col sm:flex-row print:flex-row justify-between items-start gap-6 border-b-2 border-zinc-950 pb-5 mb-6">
        <div className="space-y-1.5 min-w-0 flex-1">
          <div className="flex items-center gap-3">
            {business.logo_url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={business.logo_url}
                alt={business.name}
                className="h-12 w-12 object-contain rounded-lg border border-zinc-200 bg-white p-1 shrink-0"
              />
            )}
            <div className="min-w-0">
              <h1 className="text-xl font-black tracking-tight text-zinc-950 uppercase break-words">
                {business.name}
              </h1>
              <p className="text-sm font-bold text-zinc-800 break-words">
                {branch.name}
                {branch.code ? (
                  <span className="ml-1.5 text-xs font-mono font-semibold text-zinc-500">
                    ({branch.code})
                  </span>
                ) : null}
              </p>
            </div>
          </div>

          <div className="text-[11px] text-zinc-700 space-y-0.5 pt-1">
            {addressLines.map((line, idx) => (
              <p key={idx} className="break-words">
                {line}
              </p>
            ))}
            <div className="flex flex-wrap gap-x-4 gap-y-0.5">
              {contact.phone && <span>Tel: {contact.phone}</span>}
              {contact.email && <span className="break-all">Email: {contact.email}</span>}
              {contact.website && <span className="break-all">{contact.website}</span>}
            </div>
          </div>
        </div>

        <div className="text-left sm:text-right print:text-right shrink-0 space-y-1.5">
          <div className="text-2xl font-black tracking-tight text-zinc-950 uppercase">
            Invoice
          </div>
          <div>
            <span
              className={`inline-block rounded-md border px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${paymentBadgeClass}`}
            >
              {formatStatusLabel(order.payment_status)}
            </span>
          </div>
          <div className="text-[11px] text-zinc-700 space-y-0.5 pt-1 tabular-nums">
            <p>
              <span className="font-semibold text-zinc-500">Invoice / Order #: </span>
              <span className="font-mono font-bold text-zinc-950">
                {order.order_number_formatted}
              </span>
            </p>
            <p>
              <span className="font-semibold text-zinc-500">Issued: </span>
              <span className="font-semibold text-zinc-900">{formattedDate}</span>
            </p>
          </div>
        </div>
      </div>

      {/* Customer & Order Metadata Grid */}
      <section className="receipt-block grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-4 mb-6">
        <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 space-y-1.5">
          <h2 className="text-[10px] font-black uppercase tracking-wider text-zinc-500">
            Customer &amp; Service Details
          </h2>
          <p className="text-sm font-bold text-zinc-950 break-words">
            {order.guest_name || 'Walk-in / Table Guest'}
          </p>
          {order.guest_phone && (
            <p className="text-[11px] text-zinc-700">
              <span className="text-zinc-500">Phone: </span>
              <span className="font-medium">{order.guest_phone}</span>
            </p>
          )}
          {order.table_name && (
            <p className="text-[11px] text-zinc-700">
              <span className="text-zinc-500">Table: </span>
              <span className="font-semibold text-zinc-900">
                {order.table_name}
                {order.table_code ? ` (${order.table_code})` : ''}
              </span>
            </p>
          )}
          {order.guest_notes && (
            <p className="text-[11px] text-zinc-600 italic break-words pt-0.5">
              Note: {order.guest_notes}
            </p>
          )}
        </div>

        <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 space-y-1.5">
          <h2 className="text-[10px] font-black uppercase tracking-wider text-zinc-500">
            Order Summary
          </h2>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
            <span className="text-zinc-500">Order Status:</span>
            <span className="font-bold text-zinc-950 text-right">
              {formatStatusLabel(order.status)}
            </span>

            <span className="text-zinc-500">Payment Status:</span>
            <span className="font-bold text-zinc-950 text-right">
              {formatStatusLabel(order.payment_status)}
            </span>

            {order.payment_method && (
              <>
                <span className="text-zinc-500">Order Method:</span>
                <span className="font-semibold text-zinc-900 text-right">
                  {formatPaymentMethodLabel(order.payment_method)}
                </span>
              </>
            )}

            <span className="text-zinc-500">Currency:</span>
            <span className="font-mono font-semibold text-zinc-900 text-right">
              {order.currency}
            </span>
          </div>
        </div>
      </section>

      {/* Itemized Product Table */}
      <section className="mb-6">
        <table className="receipt-invoice-table w-full border-collapse text-left">
          <thead>
            <tr className="border-y-2 border-zinc-950 bg-zinc-100/80 text-[10px] font-black uppercase tracking-wider text-zinc-700">
              <th className="py-2.5 px-2 w-8">#</th>
              <th className="py-2.5 px-2">Item &amp; Modifiers</th>
              <th className="py-2.5 px-2 text-right w-16">Qty</th>
              <th className="py-2.5 px-2 text-right w-28">Unit Price</th>
              <th className="py-2.5 px-2 text-right w-28">Line Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-200">
            {items.map((item, idx) => {
              const { orderedQty, cancelledQty, activeQty, isCancelled, isPartiallyCancelled } =
                getItemQuantityState(item);

              return (
                <tr key={item.id} className="receipt-item align-top">
                  <td className="py-2.5 px-2 font-mono text-[11px] text-zinc-500 tabular-nums">
                    {idx + 1}
                  </td>
                  <td className="py-2.5 px-2 pr-4">
                    <div
                      className={`font-bold text-xs break-words whitespace-normal ${
                        isCancelled ? 'line-through text-zinc-400' : 'text-zinc-950'
                      }`}
                    >
                      {item.name}
                      {isCancelled && (
                        <span className="ml-2 inline-block rounded border border-red-200 bg-red-50 px-1.5 py-0.2 text-[9px] font-black uppercase text-red-700 no-underline">
                          Cancelled
                        </span>
                      )}
                      {isPartiallyCancelled && (
                        <span className="ml-2 inline-block rounded border border-amber-200 bg-amber-50 px-1.5 py-0.2 text-[9px] font-bold text-amber-800">
                          {cancelledQty}x Cancelled
                        </span>
                      )}
                    </div>

                    {item.modifiers.length > 0 && (
                      <ul className="mt-1 space-y-0.5 pl-3 text-[11px] text-zinc-600">
                        {item.modifiers.map((mod, mIdx) => (
                          <li key={mIdx} className="break-words">
                            + {mod.group_name ? `${mod.group_name}: ` : ''}
                            {mod.option_name}
                            {mod.additional_price_cents > 0
                              ? ` (${formatCurrency(mod.additional_price_cents, order.currency)})`
                              : ''}
                          </li>
                        ))}
                      </ul>
                    )}

                    {item.special_instructions && (
                      <p className="mt-1 pl-3 text-[11px] italic text-zinc-500 break-words">
                        Note: {item.special_instructions}
                      </p>
                    )}
                  </td>
                  <td
                    className={`py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap ${
                      isCancelled ? 'line-through text-zinc-400' : 'text-zinc-900'
                    }`}
                  >
                    {isPartiallyCancelled ? `${activeQty} (${orderedQty})` : orderedQty}
                  </td>
                  <td
                    className={`py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap ${
                      isCancelled ? 'line-through text-zinc-400' : 'text-zinc-900'
                    }`}
                  >
                    {formatCurrency(item.unit_price_cents, order.currency)}
                  </td>
                  <td
                    className={`py-2.5 px-2 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                      isCancelled ? 'line-through text-zinc-400' : 'text-zinc-950'
                    }`}
                  >
                    {formatCurrency(item.line_subtotal_cents, order.currency)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {/* Bottom Summary: Payment Breakdown + Totals */}
      <section className="receipt-block grid grid-cols-1 md:grid-cols-12 print:grid-cols-12 gap-6 items-start">
        {/* Payment Breakdown */}
        <div className="md:col-span-7 print:col-span-7 space-y-2.5">
          <h3 className="text-[10px] font-black uppercase tracking-wider text-zinc-500 border-b border-zinc-200 pb-1.5">
            Payment Breakdown ({payments.length}{' '}
            {payments.length === 1 ? 'transaction' : 'transactions'})
          </h3>

          {payments.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-300 p-4 text-[11px] text-zinc-500 italic">
              No payment transactions recorded for this order.
            </div>
          ) : (
            <div className="rounded-xl border border-zinc-200 divide-y divide-zinc-200 overflow-hidden">
              {payments.map((p, idx) => {
                const pTime =
                  p.paid_at || p.created_at
                    ? formatBusinessTime(p.paid_at || p.created_at, timezone)
                    : '';

                return (
                  <div
                    key={p.id || idx}
                    className="receipt-item flex items-start justify-between gap-3 p-3 text-[11px]"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-bold text-zinc-950 flex flex-wrap items-center gap-1.5">
                        <span>
                          #{idx + 1} {formatPaymentMethodLabel(p.payment_method)}
                        </span>
                        {p.payment_status && p.payment_status !== 'completed' && (
                          <span className="rounded bg-zinc-100 border border-zinc-300 px-1.5 py-0.2 text-[9px] font-bold uppercase text-zinc-700">
                            {p.payment_status}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-zinc-500 break-all">
                        Ref: {p.payment_reference || p.id.slice(0, 8)}
                        {p.external_reference ? ` • Ext: ${p.external_reference}` : ''}
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        {pTime}
                        {p.cashier_name ? ` • Cashier: ${p.cashier_name}` : ''}
                      </div>
                    </div>
                    <div className="font-mono font-bold text-zinc-950 whitespace-nowrap tabular-nums shrink-0">
                      {formatCurrency(p.amount_cents, order.currency)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Totals Card */}
        <div className="md:col-span-5 print:col-span-5 rounded-xl border border-zinc-300 bg-zinc-50/50 p-4 space-y-2 text-xs tabular-nums">
          <div className="flex justify-between gap-2 text-zinc-700">
            <span>Subtotal</span>
            <span className="font-mono whitespace-nowrap">
              {formatCurrency(order.subtotal_cents, order.currency)}
            </span>
          </div>

          {(order.discount_cents ?? 0) > 0 && (
            <div className="flex justify-between gap-2 font-semibold text-emerald-800">
              <span className="break-words">
                Discount ({order.reward_title_snapshot || 'Reward'})
              </span>
              <span className="font-mono whitespace-nowrap">
                -{formatCurrency(order.discount_cents || 0, order.currency)}
              </span>
            </div>
          )}

          {(order.reward_points_redeemed_snapshot ?? 0) > 0 && (
            <div className="flex justify-between gap-2 text-[11px] text-zinc-600">
              <span>Points Redeemed</span>
              <span className="font-mono whitespace-nowrap">
                {order.reward_points_redeemed_snapshot} pts
              </span>
            </div>
          )}

          {order.tax_cents > 0 && (
            <div className="flex justify-between gap-2 text-zinc-700">
              <span>Tax</span>
              <span className="font-mono whitespace-nowrap">
                {formatCurrency(order.tax_cents, order.currency)}
              </span>
            </div>
          )}

          {order.service_charge_cents > 0 && (
            <div className="flex justify-between gap-2 text-zinc-700">
              <span>Service Charge</span>
              <span className="font-mono whitespace-nowrap">
                {formatCurrency(order.service_charge_cents, order.currency)}
              </span>
            </div>
          )}

          <div className="flex justify-between gap-2 border-t-2 border-zinc-950 pt-2 text-sm font-black text-zinc-950">
            <span>Invoice Total</span>
            <span className="font-mono whitespace-nowrap">
              {formatCurrency(order.total_cents, order.currency)}
            </span>
          </div>

          <div className="flex justify-between gap-2 pt-1 text-zinc-800 font-bold">
            <span>Total Paid</span>
            <span className="font-mono text-emerald-700 whitespace-nowrap">
              {formatCurrency(order.paid_cents, order.currency)}
            </span>
          </div>

          <div className="flex justify-between gap-2 border-t border-zinc-300 pt-2 text-sm font-black">
            <span>Balance Due</span>
            <span
              className={`font-mono whitespace-nowrap ${
                order.balance_due_cents > 0 ? 'text-amber-800' : 'text-zinc-950'
              }`}
            >
              {formatCurrency(order.balance_due_cents, order.currency)}
            </span>
          </div>
        </div>
      </section>

      {/* Invoice Footer */}
      <div className="receipt-block mt-8 pt-4 border-t border-zinc-200 flex flex-col sm:flex-row print:flex-row items-center justify-between gap-2 text-[10.5px] text-zinc-500">
        <p className="font-semibold text-zinc-700">
          Thank you for your business! — {business.name} ({branch.name})
        </p>
        <p>Powered by WSNexa OS</p>
      </div>
    </article>
  );
};
