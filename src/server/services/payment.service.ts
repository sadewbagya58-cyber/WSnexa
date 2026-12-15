import { createAdminClient } from '@/lib/supabase/server';
import { resolveActiveBusinessContext } from '@/server/tenant/resolver';
import {
  RecordPaymentInput,
  recordPaymentSchema,
  VoidPaymentInput,
  voidPaymentSchema,
  RecordRefundInput,
  recordRefundSchema,
  PaymentMethod,
  PaymentStatus,
} from '@/lib/validation/payment';
import { OrderRecord, OrderItemRecord, OrderItemModifierRecord } from './order.service';

export interface PaymentRecord {
  id: string;
  business_id: string;
  branch_id: string;
  order_id: string;
  payment_reference: string;
  idempotency_key: string;
  amount_cents: number;
  currency: string;
  payment_method: PaymentMethod;
  payment_status: 'completed' | 'voided' | 'refunded';
  received_by: string | null;
  external_reference: string | null;
  notes: string | null;
  paid_at: string;
  created_at: string;
}

export interface PaymentEventRecord {
  id: string;
  payment_id: string | null;
  order_id: string;
  event_type: string;
  previous_status: string | null;
  new_status: string;
  amount_cents: number;
  actor_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface CashierOrderRecord extends OrderRecord {
  paid_cents: number;
  refunded_cents?: number;
  refundable_amount_cents?: number;
  balance_due_cents: number;
  payments: PaymentRecord[];
  bill_requested?: boolean;
  waiter_request_id?: string;
}

export interface ReceiptData {
  business: {
    name: string;
    logo_url: string | null;
    phone?: string | null;
    email?: string | null;
    website?: string | null;
    timezone?: string;
  };
  branch: {
    id: string;
    name: string;
    code: string | null;
    phone: string | null;
    email?: string | null;
    address: string | null;
    address_line_1?: string | null;
    address_line_2?: string | null;
    city: string | null;
    region?: string | null;
    postal_code?: string | null;
    country_code?: string | null;
    timezone?: string;
  };
  order: {
    id: string;
    order_number_formatted: string;
    table_name: string | null;
    table_code: string | null;
    guest_name: string | null;
    guest_phone: string | null;
    guest_notes: string | null;
    status: string;
    payment_status: string;
    payment_method: string;
    created_at: string;
    subtotal_cents: number;
    discount_cents?: number;
    reward_title_snapshot?: string | null;
    reward_points_redeemed_snapshot?: number;
    tax_cents: number;
    service_charge_cents: number;
    total_cents: number;
    paid_cents: number;
    balance_due_cents: number;
    currency: string;
  };
  items: Array<{
    id: string;
    name: string;
    unit_price_cents: number;
    quantity: number;
    cancelled_quantity?: number;
    status?: string;
    line_subtotal_cents: number;
    special_instructions: string | null;
    modifiers: Array<{
      group_name: string;
      option_name: string;
      additional_price_cents: number;
    }>;
  }>;
  payments: Array<PaymentRecord & { cashier_name?: string }>;
}

export class PaymentService {
  /**
   * Records payment settlement for an order via private service-role RPC.
   */
  static async recordPayment(input: RecordPaymentInput) {
    const { can, resolveAuthorizationContext } = await import('@/server/auth');
    let authContext;
    try {
      authContext = await resolveAuthorizationContext();
    } catch {
      return { success: false, message: 'Unauthorized or session context not found.' };
    }

    if (!authContext || !authContext.businessId) {
      return { success: false, message: 'Unauthorized or session context not found.' };
    }

    const parsed = recordPaymentSchema.safeParse(input);
    if (!parsed.success) {
      return {
        success: false,
        message: 'Validation failed.',
        errors: parsed.error.flatten().fieldErrors,
      };
    }

    const { orderId, amountCents, paymentMethod, externalReference, notes, idempotencyKey } = parsed.data;
    const orderResource = { type: 'order' as const, id: orderId };

    const canRecord =
      (await can({ context: authContext, permission: 'payments.record', resource: orderResource })) ||
      (await can({ context: authContext, permission: 'cashier.access', resource: orderResource }));

    if (!canRecord) {
      return { success: false, message: 'Forbidden. Missing payments.record permission.' };
    }

    const admin = createAdminClient();

    // Verify order belongs to active business
    const { data: order } = await admin
      .from('orders')
      .select('id, branch_id, business_id, status')
      .eq('id', orderId)
      .single();

    if (!order || order.business_id !== authContext.businessId) {
      return { success: false, message: 'Order not found in active business.' };
    }

    if (order.status === 'cancelled') {
      return { success: false, message: 'Cannot record payment for a cancelled order.' };
    }

    // Call private SECURITY DEFINER settlement RPC with service_role client
    const { data, error } = await admin.rpc('record_order_payment', {
      p_order_id: orderId,
      p_amount_cents: amountCents,
      p_payment_method: paymentMethod,
      p_actor_id: authContext.userId,
      p_external_reference: externalReference || null,
      p_notes: notes || null,
      p_idempotency_key: idempotencyKey,
    });

    if (error || !data) {
      return {
        success: false,
        message: error?.message || 'Failed to execute payment RPC.',
      };
    }

    const payload = data as {
      success: boolean;
      error?: string;
      payment_id?: string;
      payment_reference?: string;
      total_cents?: number;
      paid_cents?: number;
      balance_due_cents?: number;
      payment_status?: string;
      currency?: string;
      is_duplicate?: boolean;
    };

    if (!payload.success) {
      if (payload.error === 'OVERPAYMENT_NOT_ALLOWED') {
        return {
          success: false,
          message: `Overpayment not allowed. Maximum payable balance is ${payload.total_cents ? (payload.total_cents / 100).toFixed(2) : ''}.`,
          errorType: 'OVERPAYMENT_NOT_ALLOWED',
        };
      }
      return {
        success: false,
        message: payload.error || 'Failed to process payment.',
      };
    }

    if (payload.payment_status === 'paid') {
      try {
        const { LoyaltyService } = await import('@/server/services/loyalty.service');
        await LoyaltyService.processOrderPointsEarning(orderId);
      } catch (err) {
        console.error('[PaymentService.recordPayment] Loyalty earning error:', err);
      }

      // Automated Inventory Consumption Trigger for completed / paid stage (Phase 28)
      try {
        const { ConsumptionService } = await import('@/server/services/consumption.service');
        await ConsumptionService.processOrderStageConsumption(orderId, 'completed', authContext.userId);
      } catch (consErr) {
        console.error('[PaymentService.recordPayment] Automated consumption trigger error:', consErr);
      }
    }

    try {
      const { AuditService } = await import('./audit.service');
      await AuditService.logAuditEvent({
        businessId: authContext.businessId,
        branchId: authContext.activeBranchId || null,
        actorUserId: authContext.userId,
        action: 'cashier.payment.recorded',
        entityType: 'payment',
        entityId: payload.payment_id || orderId,
        newValues: {
          payment_id: payload.payment_id,
          order_id: orderId,
          amount_cents: amountCents,
          payment_method: paymentMethod,
          payment_status: payload.payment_status,
          balance_due_cents: payload.balance_due_cents,
        },
        metadata: {
          payment_reference: payload.payment_reference,
          external_reference: externalReference,
          notes,
        },
      });
    } catch (auditErr) {
      console.warn('[PaymentService.recordPayment] Audit warning:', auditErr);
    }

    return {
      success: true,
      message: payload.is_duplicate ? 'Duplicate payment entry detected.' : 'Payment recorded successfully.',
      data: {
        paymentId: payload.payment_id!,
        paymentReference: payload.payment_reference!,
        totalCents: payload.total_cents!,
        paidCents: payload.paid_cents!,
        balanceDueCents: payload.balance_due_cents!,
        paymentStatus: payload.payment_status!,
        currency: payload.currency!,
      },
    };
  }

  /**
   * Fetches active and settled branch orders with payment history, derived balances,
   * and bill requests for Cashier POS.
   * Ensures orders transitioning to `paid` remain visible regardless of creation age.
   */
  static async getCashierOrders(options?: { search?: string }): Promise<CashierOrderRecord[]> {
    const { can, resolveAuthorizationContext } = await import('@/server/auth');
    let authContext;
    try {
      authContext = await resolveAuthorizationContext();
    } catch {
      return [];
    }
    if (!authContext || !authContext.activeBranchId) return [];

    const branchResource = { type: 'branch' as const, id: authContext.activeBranchId };
    const canAccess =
      (await can({ context: authContext, permission: 'cashier.access', resource: branchResource })) ||
      (await can({ context: authContext, permission: 'orders.view', resource: branchResource }));

    if (!canAccess) return [];

    const admin = createAdminClient();
    const branchId = authContext.activeBranchId;
    const orderSelect = `
      *,
      table:dining_tables(id, name, code, table_number),
      items:order_items(
        id,
        menu_item_id,
        item_name_snapshot,
        unit_price_cents_snapshot,
        quantity,
        cancelled_quantity,
        status,
        line_subtotal_cents,
        special_instructions,
        order_item_modifiers(
          id,
          group_name_snapshot,
          option_name_snapshot,
          additional_price_cents_snapshot
        )
      )
    `;

    const cleanSearch = options?.search?.trim();

    // 1. Concurrently fetch unsettled orders, recently paid orders (ordered by updated_at so newly paid older orders never vanish),
    // optional search matches across full branch history, and pending bill requests.
    const [unsettledRes, paidRes, searchRes, billRequestsRes] = await Promise.all([
      admin
        .from('orders')
        .select(orderSelect)
        .eq('branch_id', branchId)
        .eq('approval_status', 'approved')
        .neq('payment_status', 'paid')
        .order('created_at', { ascending: false }),

      admin
        .from('orders')
        .select(orderSelect)
        .eq('branch_id', branchId)
        .eq('approval_status', 'approved')
        .eq('payment_status', 'paid')
        .order('updated_at', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(500),

      cleanSearch
        ? admin
            .from('orders')
            .select(orderSelect)
            .eq('branch_id', branchId)
            .eq('approval_status', 'approved')
            .or(`order_number_formatted.ilike.%${cleanSearch}%,guest_name.ilike.%${cleanSearch}%`)
            .order('created_at', { ascending: false })
            .limit(100)
        : Promise.resolve({ data: null, error: null }),

      admin
        .from('waiter_requests')
        .select('id, order_id')
        .eq('branch_id', branchId)
        .eq('request_type', 'need_bill')
        .eq('status', 'pending'),
    ]);

    const orderMap = new Map<string, NonNullable<typeof unsettledRes.data>[number]>();
    for (const row of unsettledRes.data || []) {
      orderMap.set(row.id, row);
    }
    for (const row of paidRes.data || []) {
      if (!orderMap.has(row.id)) orderMap.set(row.id, row);
    }
    for (const row of searchRes.data || []) {
      if (!orderMap.has(row.id)) orderMap.set(row.id, row);
    }

    const orders = Array.from(orderMap.values()).sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );

    if (orders.length === 0) return [];

    const orderIds = orders.map((o) => o.id);

    // 2. Fetch Payments and Refund Events in URL-safe chunks
    const chunkSize = 100;
    const chunks: string[][] = [];
    for (let i = 0; i < orderIds.length; i += chunkSize) {
      chunks.push(orderIds.slice(i, i + chunkSize));
    }

    const [paymentChunks, refundEventChunks] = await Promise.all([
      Promise.all(
        chunks.map((ids) =>
          admin
            .from('payments')
            .select('*')
            .in('order_id', ids)
            .order('created_at', { ascending: true })
        )
      ),
      Promise.all(
        chunks.map((ids) =>
          admin
            .from('payment_events')
            .select('order_id, amount_cents')
            .in('order_id', ids)
            .eq('event_type', 'refund_issued')
        )
      ),
    ]);

    const payments = paymentChunks.flatMap((res) => res.data || []);
    const refundEvents = refundEventChunks.flatMap((res) => res.data || []);

    const paymentsByOrder = new Map<string, PaymentRecord[]>();
    if (payments) {
      for (const p of payments as unknown as PaymentRecord[]) {
        const existing = paymentsByOrder.get(p.order_id) || [];
        existing.push(p);
        paymentsByOrder.set(p.order_id, existing);
      }
    }

    const refundedByOrder = new Map<string, number>();
    if (refundEvents) {
      for (const re of refundEvents) {
        refundedByOrder.set(re.order_id, (refundedByOrder.get(re.order_id) || 0) + (re.amount_cents || 0));
      }
    }

    const pendingBillMap = new Map<string, string>();
    if (billRequestsRes.data) {
      for (const req of billRequestsRes.data) {
        if (req.order_id) pendingBillMap.set(req.order_id, req.id);
      }
    }

    // 4. Calculate Derived Totals, Balances, and Authoritative Refundable Amounts
    return orders.map((o) => {
      const orderPayments = paymentsByOrder.get(o.id) || [];
      const completedPayments = orderPayments.filter((p) => p.payment_status === 'completed');
      const paidCents = completedPayments.reduce((sum, p) => sum + p.amount_cents, 0);

      // Explicitly refunded payment records count as refunded
      const refundedPayments = orderPayments.filter((p) => p.payment_status === 'refunded');
      const refundedPaymentsCents = refundedPayments.reduce((sum, p) => sum + p.amount_cents, 0);
      const refundedEventsCents = refundedByOrder.get(o.id) || 0;
      const refundedCents = Math.max(refundedEventsCents, refundedPaymentsCents);

      const refundableAmountCents = Math.max(0, paidCents - refundedCents);
      const balanceDueCents = o.status === 'cancelled' ? 0 : Math.max(0, o.total_cents - paidCents);

      return {
        ...o,
        paid_cents: paidCents,
        refunded_cents: refundedCents,
        refundable_amount_cents: refundableAmountCents,
        balance_due_cents: balanceDueCents,
        payments: orderPayments,
        bill_requested: pendingBillMap.has(o.id),
        waiter_request_id: pendingBillMap.get(o.id),
      } as unknown as CashierOrderRecord;
    });
  }

  /**
   * Resolves complete order itemization and payment breakdown for printable receipt generation.
   */
  static async getOrderReceiptData(orderId: string): Promise<ReceiptData | null> {
    const context = await resolveActiveBusinessContext();
    if (!context || !context.activeBranch) return null;

    const admin = createAdminClient();

    const { data: order, error } = await admin
      .from('orders')
      .select(`
        *,
        table:dining_tables(id, name, code, table_number),
        items:order_items(
          id,
          menu_item_id,
          item_name_snapshot,
          unit_price_cents_snapshot,
          quantity,
          cancelled_quantity,
          status,
          line_subtotal_cents,
          special_instructions,
          order_item_modifiers(
            id,
            group_name_snapshot,
            option_name_snapshot,
            additional_price_cents_snapshot
          )
        )
      `)
      .eq('id', orderId)
      .eq('branch_id', context.activeBranch.id)
      .single();

    if (error || !order) return null;

    const [{ data: payments }, { data: branchRow }, { data: businessRow }] = await Promise.all([
      admin
        .from('payments')
        .select('*')
        .eq('order_id', orderId)
        .order('created_at', { ascending: true }),
      admin
        .from('branches')
        .select('id, name, code, phone, email, address_line_1, address_line_2, city, region, postal_code, country_code, timezone')
        .eq('id', order.branch_id)
        .maybeSingle(),
      admin
        .from('businesses')
        .select('id, name, logo_url, phone, email, website, timezone')
        .eq('id', order.business_id)
        .maybeSingle(),
    ]);

    const orderPayments = (payments as unknown as PaymentRecord[]) || [];
    const completedPayments = orderPayments.filter((p) => p.payment_status === 'completed');
    const paidCents = completedPayments.reduce((sum, p) => sum + p.amount_cents, 0);
    const balanceDueCents = order.status === 'cancelled' ? 0 : Math.max(0, order.total_cents - paidCents);

    const userIds = Array.from(new Set(orderPayments.map((p) => p.received_by).filter(Boolean))) as string[];
    const cashierMap = new Map<string, string>();
    if (userIds.length > 0) {
      const { data: profs } = await admin
        .from('user_profiles')
        .select('id, first_name, last_name, email')
        .in('id', userIds);
      (profs || []).forEach((p) => {
        const name = `${p.first_name || ''} ${p.last_name || ''}`.trim() || p.email || 'Cashier';
        cashierMap.set(p.id, name);
      });
    }

    const paymentsWithCashier = orderPayments.map((p) => {
      const actorId = p.received_by;
      return {
        ...p,
        cashier_name: actorId ? cashierMap.get(actorId) || 'Staff Cashier' : 'Direct POS',
      };
    });

    const bizObj = context.business as unknown as {
      logo_url?: string | null;
      phone?: string | null;
      email?: string | null;
      website?: string | null;
    };

    const addressLine1 = branchRow?.address_line_1?.trim() || context.activeBranch.address_line1?.trim() || null;
    const addressLine2 = branchRow?.address_line_2?.trim() || null;
    const combinedStreetAddress = [addressLine1, addressLine2].filter(Boolean).join(', ') || null;

    return {
      business: {
        name: businessRow?.name || context.business.name,
        logo_url: businessRow?.logo_url || bizObj.logo_url || null,
        phone: businessRow?.phone?.trim() || bizObj.phone || null,
        email: businessRow?.email?.trim() || bizObj.email || null,
        website: businessRow?.website?.trim() || bizObj.website || null,
        timezone: businessRow?.timezone || context.business.timezone || 'UTC',
      },
      branch: {
        id: branchRow?.id || context.activeBranch.id,
        name: branchRow?.name || context.activeBranch.name,
        code: branchRow?.code || context.activeBranch.code || null,
        phone: branchRow?.phone?.trim() || context.activeBranch.phone?.trim() || null,
        email: branchRow?.email?.trim() || context.activeBranch.email?.trim() || null,
        address: combinedStreetAddress,
        address_line_1: addressLine1,
        address_line_2: addressLine2,
        city: branchRow?.city?.trim() || context.activeBranch.city?.trim() || null,
        region: branchRow?.region?.trim() || null,
        postal_code: branchRow?.postal_code?.trim() || null,
        country_code: branchRow?.country_code?.trim() || null,
        timezone: branchRow?.timezone || context.activeBranch.timezone || context.business.timezone || 'UTC',
      },
      order: {
        id: order.id,
        order_number_formatted: order.order_number_formatted,
        table_name: order.table?.name || null,
        table_code: order.table?.code || null,
        guest_name: order.guest_name || null,
        guest_phone: order.guest_phone || null,
        guest_notes: order.guest_notes || null,
        status: order.status,
        payment_status: order.payment_status,
        payment_method: order.payment_method,
        created_at: order.created_at,
        subtotal_cents: order.subtotal_cents,
        discount_cents: (order as { discount_cents?: number }).discount_cents || 0,
        reward_title_snapshot: (order as { reward_title_snapshot?: string | null }).reward_title_snapshot || null,
        reward_points_redeemed_snapshot: (order as { reward_points_redeemed_snapshot?: number }).reward_points_redeemed_snapshot || 0,
        tax_cents: order.tax_cents,
        service_charge_cents: order.service_charge_cents,
        total_cents: order.total_cents,
        paid_cents: paidCents,
        balance_due_cents: balanceDueCents,
        currency: order.currency,
      },
      items: ((order.items || []) as OrderItemRecord[]).map((item) => ({
        id: item.id,
        name: item.item_name_snapshot,
        unit_price_cents: item.unit_price_cents_snapshot,
        quantity: item.quantity,
        cancelled_quantity: item.cancelled_quantity || 0,
        status: item.status || 'active',
        line_subtotal_cents: item.line_subtotal_cents,
        special_instructions: item.special_instructions || null,
        modifiers: ((item.order_item_modifiers || []) as OrderItemModifierRecord[]).map((mod) => ({
          group_name: mod.group_name_snapshot,
          option_name: mod.option_name_snapshot,
          additional_price_cents: mod.additional_price_cents_snapshot,
        })),
      })),
      payments: paymentsWithCashier,
    };
  }

  /**
   * Void payment record (Manager / Owner authorization required).
   */
  static async voidPayment(input: VoidPaymentInput) {
    const { can, resolveAuthorizationContext } = await import('@/server/auth');
    let authContext;
    try {
      authContext = await resolveAuthorizationContext();
    } catch {
      return { success: false, message: 'Unauthorized.' };
    }

    if (!authContext || !authContext.businessId) {
      return { success: false, message: 'Unauthorized.' };
    }

    const parsed = voidPaymentSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false, message: 'Invalid input data.' };
    }

    const { paymentId, orderId, reason } = parsed.data;
    const orderResource = { type: 'order' as const, id: orderId };

    const canVoid = await can({
      context: authContext,
      permission: 'payments.void',
      resource: orderResource,
    });

    if (!canVoid) {
      return { success: false, message: 'Forbidden. Missing payments.void permission.' };
    }

    const admin = createAdminClient();

    const { data: payment } = await admin
      .from('payments')
      .select('*')
      .eq('id', paymentId)
      .eq('order_id', orderId)
      .single();

    if (!payment || payment.business_id !== authContext.businessId) {
      return { success: false, message: 'Payment record not found.' };
    }

    if (payment.payment_status === 'voided') {
      return { success: false, message: 'Payment is already voided.' };
    }

    // 1. Void payment row
    const { error: voidErr } = await admin
      .from('payments')
      .update({
        payment_status: 'voided',
        notes: payment.notes ? `${payment.notes} | VOIDED: ${reason}` : `VOIDED: ${reason}`,
        updated_at: new Date().toISOString(),
      })
      .eq('id', paymentId);

    if (voidErr) {
      return { success: false, message: voidErr.message };
    }

    // 2. Recalculate remaining payments for order
    const { data: remainingPayments } = await admin
      .from('payments')
      .select('amount_cents')
      .eq('order_id', orderId)
      .eq('payment_status', 'completed');

    const totalPaidRemaining = (remainingPayments || []).reduce((sum, p) => sum + p.amount_cents, 0);

    const { data: order } = await admin.from('orders').select('total_cents').eq('id', orderId).single();
    const totalCents = order?.total_cents || 0;

    let newPaymentStatus: PaymentStatus = 'unpaid';
    if (totalPaidRemaining >= totalCents && totalCents > 0) {
      newPaymentStatus = 'paid';
    } else if (totalPaidRemaining > 0) {
      newPaymentStatus = 'partially_paid';
    } else {
      newPaymentStatus = 'voided';
    }

    await admin.from('orders').update({ payment_status: newPaymentStatus }).eq('id', orderId);

    // 3. Log audit event
    await admin.from('payment_events').insert({
      payment_id: paymentId,
      order_id: orderId,
      event_type: 'payment_voided',
      previous_status: payment.payment_status,
      new_status: 'voided',
      amount_cents: payment.amount_cents,
      actor_id: authContext.userId,
      metadata: { reason, voided_by: authContext.userId },
    });

    try {
      const { AuditService } = await import('./audit.service');
      await AuditService.logAuditEvent({
        businessId: authContext.businessId,
        branchId: payment.branch_id || authContext.activeBranchId || null,
        actorUserId: authContext.userId,
        action: 'cashier.payment.voided',
        entityType: 'payment',
        entityId: paymentId,
        oldValues: { payment_status: payment.payment_status, amount_cents: payment.amount_cents },
        newValues: { payment_status: 'voided' },
        reason: reason || 'Payment voided by staff',
        metadata: { order_id: orderId },
      });
    } catch (auditErr) {
      console.warn('[PaymentService.voidPayment] Audit warning:', auditErr);
    }

    return { success: true, message: 'Payment voided successfully.' };
  }

  /**
   * Calculates the authoritative refundable amount for an order.
   */
  static async calculateAuthoritativeRefundableAmount(orderId: string): Promise<{
    totalPaidCents: number;
    totalRefundedCents: number;
    refundableAmountCents: number;
    payments: PaymentRecord[];
  }> {
    const admin = createAdminClient();
    const [{ data: payments }, { data: refundEvents }] = await Promise.all([
      admin
        .from('payments')
        .select('*')
        .eq('order_id', orderId)
        .order('created_at', { ascending: true }),
      admin
        .from('payment_events')
        .select('amount_cents')
        .eq('order_id', orderId)
        .eq('event_type', 'refund_issued'),
    ]);

    const orderPayments = (payments as unknown as PaymentRecord[]) || [];
    const completedPayments = orderPayments.filter((p) => p.payment_status === 'completed');
    const totalPaidCents = completedPayments.reduce((sum, p) => sum + p.amount_cents, 0);

    const refundedPayments = orderPayments.filter((p) => p.payment_status === 'refunded');
    const refundedPaymentsCents = refundedPayments.reduce((sum, p) => sum + p.amount_cents, 0);
    const refundedEventsCents = (refundEvents || []).reduce((sum, re) => sum + (re.amount_cents || 0), 0);
    const totalRefundedCents = Math.max(refundedEventsCents, refundedPaymentsCents);

    const refundableAmountCents = Math.max(0, totalPaidCents - totalRefundedCents);

    return {
      totalPaidCents,
      totalRefundedCents,
      refundableAmountCents,
      payments: orderPayments,
    };
  }

  /**
   * Records a partial or full refund for an order.
   * Strictly enforces: requestedAmountCents <= authoritativeRefundableCents.
   */
  static async recordRefund(input: RecordRefundInput): Promise<{
    success: boolean;
    message: string;
    data?: {
      orderId: string;
      refundedCents: number;
      remainingRefundableCents: number;
      paymentStatus: string;
      is_duplicate?: boolean;
    };
    errorType?: string;
  }> {
    const { can, resolveAuthorizationContext } = await import('@/server/auth');
    let authContext;
    try {
      authContext = await resolveAuthorizationContext();
    } catch {
      return { success: false, message: 'Unauthorized or session context not found.' };
    }

    if (!authContext || !authContext.businessId) {
      return { success: false, message: 'Unauthorized or session context not found.' };
    }

    const parsed = recordRefundSchema.safeParse(input);
    if (!parsed.success) {
      return {
        success: false,
        message: 'Validation failed: ' + parsed.error.issues.map((i) => i.message).join(', '),
      };
    }

    const { orderId, amountCents, refundMethod, reason, notes, idempotencyKey } = parsed.data;
    const orderResource = { type: 'order' as const, id: orderId };

    const canRefund =
      (await can({ context: authContext, permission: 'payments.record', resource: orderResource })) ||
      (await can({ context: authContext, permission: 'cashier.access', resource: orderResource })) ||
      authContext.isBusinessOwner;

    if (!canRefund) {
      return { success: false, message: 'Forbidden. Missing permissions to process refund.' };
    }

    const admin = createAdminClient();

    // 1. Verify order belongs to active business
    const { data: order } = await admin
      .from('orders')
      .select('id, business_id, branch_id, status, payment_status, total_cents, currency')
      .eq('id', orderId)
      .maybeSingle();

    if (!order || order.business_id !== authContext.businessId) {
      return { success: false, message: 'Order not found in active business.' };
    }

    // 2. Idempotency Check
    const { data: existingEvent } = await admin
      .from('payment_events')
      .select('id, amount_cents, new_status, metadata')
      .eq('order_id', orderId)
      .eq('event_type', 'refund_issued')
      .filter('metadata->>idempotency_key', 'eq', idempotencyKey)
      .maybeSingle();

    if (existingEvent) {
      return {
        success: true,
        message: 'Duplicate refund request detected (idempotent replay).',
        data: {
          orderId,
          refundedCents: existingEvent.amount_cents,
          remainingRefundableCents: 0,
          paymentStatus: existingEvent.new_status,
          is_duplicate: true,
        },
      };
    }

    // 3. Compute Authoritative Refundable Amount
    const { totalPaidCents, totalRefundedCents, refundableAmountCents, payments } =
      await this.calculateAuthoritativeRefundableAmount(orderId);

    if (totalPaidCents <= 0) {
      return {
        success: false,
        message: 'Cannot process refund: No successful payments found on this unpaid order.',
        errorType: 'ORDER_UNPAID',
      };
    }

    if (refundableAmountCents <= 0) {
      return {
        success: false,
        message: 'No refundable amount remaining for this order.',
        errorType: 'NO_REFUNDABLE_AMOUNT',
      };
    }

    // 4. Strict Backend Boundary: requested amount must NOT exceed authoritative refundable amount
    if (amountCents > refundableAmountCents) {
      return {
        success: false,
        message: `Requested refund amount of ${(amountCents / 100).toFixed(2)} exceeds authoritative refundable balance of ${(refundableAmountCents / 100).toFixed(2)}.`,
        errorType: 'REFUND_EXCEEDS_REFUNDABLE',
      };
    }

    const newTotalRefunded = totalRefundedCents + amountCents;
    const isFullRefund = newTotalRefunded >= totalPaidCents;
    const newPaymentStatus: PaymentStatus = isFullRefund ? 'refunded' : 'partially_refunded';

    // 5. Insert payment_events Audit Row
    const completedPayments = payments.filter((p) => p.payment_status === 'completed');
    const primaryPaymentId = completedPayments[0]?.id || null;

    const { error: eventErr } = await admin.from('payment_events').insert({
      payment_id: primaryPaymentId,
      order_id: orderId,
      event_type: 'refund_issued',
      previous_status: order.payment_status,
      new_status: newPaymentStatus,
      amount_cents: amountCents,
      actor_id: authContext.userId,
      metadata: {
        reason,
        refund_method: refundMethod || 'cash',
        notes: notes || null,
        idempotency_key: idempotencyKey,
        refunded_cents_before: totalRefundedCents,
        refunded_cents_after: newTotalRefunded,
        is_full_refund: isFullRefund,
      },
    });

    if (eventErr) {
      return { success: false, message: `Failed to record refund event: ${eventErr.message}` };
    }

    // 6. Update Orders Row
    const { error: orderErr } = await admin
      .from('orders')
      .update({
        payment_status: newPaymentStatus,
        refund_eligibility: isFullRefund ? 'processed' : 'eligible',
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderId);

    if (orderErr) {
      return { success: false, message: `Failed to update order status: ${orderErr.message}` };
    }

    // 7. If Full Refund Reached, Mark Completed Payments as Refunded
    if (isFullRefund) {
      await admin
        .from('payments')
        .update({
          payment_status: 'refunded',
          refunded_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('order_id', orderId)
        .eq('payment_status', 'completed');
    }

    // 8. Audit Logging
    try {
      const { AuditService } = await import('./audit.service');
      await AuditService.logAuditEvent({
        businessId: authContext.businessId,
        branchId: order.branch_id || authContext.activeBranchId || null,
        actorUserId: authContext.userId,
        action: 'cashier.payment.refunded',
        entityType: 'payment',
        entityId: primaryPaymentId || orderId,
        oldValues: { payment_status: order.payment_status },
        newValues: { payment_status: newPaymentStatus, refunded_cents: amountCents },
        reason: reason || 'Refund processed by cashier',
        metadata: {
          order_id: orderId,
          refund_method: refundMethod,
          is_full_refund: isFullRefund,
          remaining_refundable_cents: refundableAmountCents - amountCents,
        },
      });
    } catch (auditErr) {
      console.warn('[PaymentService.recordRefund] Audit warning:', auditErr);
    }

    return {
      success: true,
      message: isFullRefund ? 'Full refund processed successfully.' : 'Partial refund processed successfully.',
      data: {
        orderId,
        refundedCents: amountCents,
        remainingRefundableCents: Math.max(0, refundableAmountCents - amountCents),
        paymentStatus: newPaymentStatus,
      },
    };
  }
}
