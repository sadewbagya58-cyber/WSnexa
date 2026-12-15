import { ReceiptData } from '@/server/services/payment.service';

export type ReceiptPrintFormat = 'thermal_80mm' | 'a4_invoice';

export function formatBranchAddressLines(branch: ReceiptData['branch']): string[] {
  const streetParts = [branch.address_line_1, branch.address_line_2]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part));

  const streetLine =
    streetParts.length > 0
      ? streetParts.join(', ')
      : branch.address?.trim() || null;

  const localityParts = [branch.city, branch.region, branch.postal_code]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part));

  // Avoid repeating city if streetLine came from legacy branch.address and already equals city
  const filteredLocalityParts = localityParts.filter((part) => {
    if (!streetLine) return true;
    return streetLine.toLowerCase() !== part.toLowerCase();
  });

  const localityLine =
    filteredLocalityParts.length > 0 ? filteredLocalityParts.join(', ') : null;

  const lines: string[] = [];
  if (streetLine) lines.push(streetLine);
  if (localityLine) lines.push(localityLine);

  return lines;
}

export function getBranchContactDetails(
  branch: ReceiptData['branch'],
  business: ReceiptData['business']
): {
  phone: string | null;
  email: string | null;
  website: string | null;
} {
  return {
    phone: branch.phone?.trim() || business.phone?.trim() || null,
    email: branch.email?.trim() || business.email?.trim() || null,
    website: business.website?.trim() || null,
  };
}

export function formatPaymentMethodLabel(method: string | null | undefined): string {
  if (!method) return '—';
  switch (method) {
    case 'cash':
      return 'Cash';
    case 'card':
      return 'Card';
    case 'qr_pay':
      return 'QR Pay';
    case 'pay_at_counter':
      return 'Pay at Counter';
    default:
      return method.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }
}

export function formatStatusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function getItemQuantityState(item: ReceiptData['items'][number]) {
  const orderedQty = item.quantity;
  const cancelledQty = item.cancelled_quantity || 0;
  const isCancelled = item.status === 'cancelled' || (orderedQty > 0 && cancelledQty >= orderedQty);
  const isPartiallyCancelled = !isCancelled && cancelledQty > 0;
  const activeQty = isCancelled ? 0 : Math.max(0, orderedQty - cancelledQty);

  return {
    orderedQty,
    cancelledQty,
    activeQty,
    isCancelled,
    isPartiallyCancelled,
  };
}
