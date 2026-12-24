import Decimal from 'decimal.js';

Decimal.set({ precision: 24, rounding: Decimal.ROUND_HALF_UP });

export type NumericLike = string | number | Decimal | { toString(): string };

export function d(val: NumericLike | null | undefined): Decimal {
  if (val === null || val === undefined || val === '') return new Decimal(0);
  return new Decimal(val.toString());
}

export function roundMoney(val: NumericLike): number {
  return d(val).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
}

export function roundMoneyStr(val: NumericLike): string {
  return d(val).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

export function roundRateStr(val: NumericLike): string {
  return d(val).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4);
}

/**
 * Formats a Date (or ISO string) into a local calendar day key (YYYY-MM-DD)
 * so midnight boundaries match local start-of-day queries consistently.
 */
export function toLocalDateKey(value: Date | string): string {
  const dt = value instanceof Date ? value : new Date(value);
  const year = dt.getFullYear();
  const month = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Formats a Date (or ISO string) into a local calendar month key (YYYY-MM).
 */
export function toLocalMonthKey(value: Date | string): string {
  const dt = value instanceof Date ? value : new Date(value);
  const year = dt.getFullYear();
  const month = String(dt.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/**
 * Caps cumulative return refund amounts on a discounted sale so line rounding
 * can never exceed the remaining refundable product revenue (avoiding 0.01 DZD drift).
 */
export function reconcileReturnLineRefunds(params: {
  rawLineRefunds: Decimal[];
  maxRemainingRefundable: Decimal;
}): { lineRefunds: Decimal[]; refundTotal: Decimal } {
  const cap = Decimal.max(0, params.maxRemainingRefundable.toDecimalPlaces(2, Decimal.ROUND_HALF_UP));
  const lineRefunds = params.rawLineRefunds.map((v) =>
    Decimal.max(0, v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP))
  );
  let total = lineRefunds.reduce((acc, v) => acc.plus(v), new Decimal(0));

  if (total.gt(cap)) {
    let excess = total.minus(cap);
    for (let i = lineRefunds.length - 1; i >= 0 && excess.gt(0); i--) {
      const cut = Decimal.min(lineRefunds[i], excess);
      lineRefunds[i] = lineRefunds[i].minus(cut).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      excess = excess.minus(cut);
    }
    total = lineRefunds.reduce((acc, v) => acc.plus(v), new Decimal(0));
  }

  return { lineRefunds, refundTotal: total.toDecimalPlaces(2, Decimal.ROUND_HALF_UP) };
}

export interface PurchaseAllocationInputItem {
  variantId: number;
  qty: number;
  unitPriceForeign: NumericLike;
  batchCode?: string;
  expiryDate?: string | null;
}

export interface PurchaseAllocationResultItem {
  variantId: number;
  qty: number;
  unitPriceForeign: string;
  unitPriceDzd: string;
  allocatedExtraDzd: string;
  landedUnitCostDzd: string;
  lineTotalDzd: string;
  batchCode: string;
  expiryDate: string | null;
}

export interface PurchaseAllocationSummary {
  subtotalForeign: string;
  subtotalDzd: string;
  shippingCostDzd: string;
  transportCostDzd: string;
  extraFeesDzd: string;
  totalDzd: string;
  items: PurchaseAllocationResultItem[];
}

export function allocatePurchaseLandedCosts(params: {
  items: PurchaseAllocationInputItem[];
  exchangeRateUsed: NumericLike;
  shippingCostDzd: NumericLike;
  transportCostDzd: NumericLike;
  extraFeesDzd: NumericLike;
  batchPrefix?: string;
}): PurchaseAllocationSummary {
  const rate = d(params.exchangeRateUsed);
  if (rate.lte(0)) {
    throw new Error('Exchange rate must be greater than zero');
  }
  if (!params.items.length) {
    throw new Error('Purchase must contain at least one item');
  }

  const shipping = d(params.shippingCostDzd).toDecimalPlaces(2);
  const transport = d(params.transportCostDzd).toDecimalPlaces(2);
  const extra = d(params.extraFeesDzd).toDecimalPlaces(2);
  const totalExtra = shipping.plus(transport).plus(extra);

  let subtotalForeign = new Decimal(0);
  let totalQty = 0;

  const rawLines = params.items.map((item, idx) => {
    if (item.qty <= 0 || !Number.isInteger(item.qty)) {
      throw new Error(`Invalid quantity for variant ${item.variantId}`);
    }
    const unitForeign = d(item.unitPriceForeign);
    if (unitForeign.lt(0)) {
      throw new Error(`Invalid unit price for variant ${item.variantId}`);
    }
    const lineForeign = unitForeign.times(item.qty);
    const lineBaseDzd = lineForeign.times(rate).toDecimalPlaces(2);
    subtotalForeign = subtotalForeign.plus(lineForeign);
    totalQty += item.qty;

    return {
      variantId: item.variantId,
      qty: item.qty,
      unitForeign,
      lineBaseDzd,
      batchCode: item.batchCode?.trim() || `${params.batchPrefix || 'BATCH'}-${idx + 1}`,
      expiryDate: item.expiryDate || null,
    };
  });

  const subtotalDzd = rawLines.reduce(
    (acc, line) => acc.plus(line.lineBaseDzd),
    new Decimal(0)
  );
  const grandTotalDzd = subtotalDzd.plus(totalExtra).toDecimalPlaces(2);

  let allocatedSoFar = new Decimal(0);

  const allocatedItems: PurchaseAllocationResultItem[] = rawLines.map((line, index) => {
    let lineExtra = new Decimal(0);
    if (totalExtra.gt(0)) {
      if (index === rawLines.length - 1) {
        lineExtra = totalExtra.minus(allocatedSoFar).toDecimalPlaces(2);
      } else if (subtotalDzd.gt(0)) {
        lineExtra = totalExtra.times(line.lineBaseDzd).div(subtotalDzd).toDecimalPlaces(2);
      } else {
        lineExtra = totalExtra.times(line.qty).div(totalQty).toDecimalPlaces(2);
      }
      allocatedSoFar = allocatedSoFar.plus(lineExtra);
    }

    const lineTotalDzd = line.lineBaseDzd.plus(lineExtra).toDecimalPlaces(2);
    const unitPriceDzd = line.unitForeign.times(rate).toDecimalPlaces(4);
    const landedUnitCostDzd = lineTotalDzd.div(line.qty).toDecimalPlaces(4);

    return {
      variantId: line.variantId,
      qty: line.qty,
      unitPriceForeign: line.unitForeign.toDecimalPlaces(4).toFixed(4),
      unitPriceDzd: unitPriceDzd.toFixed(4),
      allocatedExtraDzd: lineExtra.toFixed(2),
      landedUnitCostDzd: landedUnitCostDzd.toFixed(4),
      lineTotalDzd: lineTotalDzd.toFixed(2),
      batchCode: line.batchCode,
      expiryDate: line.expiryDate,
    };
  });

  return {
    subtotalForeign: subtotalForeign.toDecimalPlaces(4).toFixed(4),
    subtotalDzd: subtotalDzd.toFixed(2),
    shippingCostDzd: shipping.toFixed(2),
    transportCostDzd: transport.toFixed(2),
    extraFeesDzd: extra.toFixed(2),
    totalDzd: grandTotalDzd.toFixed(2),
    items: allocatedItems,
  };
}

export interface BatchCandidate {
  id: number;
  remainingQty: number;
  expiryDate: Date | string | null;
  receivedAt: Date | string;
  landedUnitCostDzd: NumericLike;
}

export interface BatchAllocationSlice {
  batchId: number;
  qty: number;
  unitCostDzd: string;
}

export function pickFefoBatches(
  batches: BatchCandidate[],
  requestedQty: number,
  preferredBatchId?: number | null
): BatchAllocationSlice[] {
  if (!Number.isInteger(requestedQty) || requestedQty <= 0) {
    throw new Error('Requested quantity must be a positive integer');
  }

  const available = batches.filter((b) => b.remainingQty > 0);
  const totalAvailable = available.reduce((sum, b) => sum + b.remainingQty, 0);

  if (totalAvailable < requestedQty) {
    throw new Error(`Insufficient stock: requested ${requestedQty}, available ${totalAvailable}`);
  }

  const sorted = [...available].sort((a, b) => {
    if (preferredBatchId) {
      if (a.id === preferredBatchId && b.id !== preferredBatchId) return -1;
      if (b.id === preferredBatchId && a.id !== preferredBatchId) return 1;
    }

    const aExp = a.expiryDate ? new Date(a.expiryDate).getTime() : Number.POSITIVE_INFINITY;
    const bExp = b.expiryDate ? new Date(b.expiryDate).getTime() : Number.POSITIVE_INFINITY;

    if (aExp !== bExp) return aExp - bExp;
    return new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime();
  });

  const slices: BatchAllocationSlice[] = [];
  let remaining = requestedQty;

  for (const batch of sorted) {
    if (remaining <= 0) break;
    const take = Math.min(batch.remainingQty, remaining);
    if (take > 0) {
      slices.push({
        batchId: batch.id,
        qty: take,
        unitCostDzd: d(batch.landedUnitCostDzd).toDecimalPlaces(4).toFixed(4),
      });
      remaining -= take;
    }
  }

  return slices;
}

export function getSaleProductRevenueDzd(sale: {
  subtotalDzd?: NumericLike | null;
  discountDzd?: NumericLike | null;
  totalDzd: NumericLike;
}): Decimal {
  if (sale.subtotalDzd !== undefined && sale.subtotalDzd !== null) {
    return Decimal.max(0, d(sale.subtotalDzd).minus(d(sale.discountDzd)));
  }
  return d(sale.totalDzd);
}

export function getSaleDeliveryFeeDzd(sale: {
  subtotalDzd?: NumericLike | null;
  discountDzd?: NumericLike | null;
  totalDzd: NumericLike;
}): Decimal {
  if (sale.subtotalDzd === undefined || sale.subtotalDzd === null) {
    return new Decimal(0);
  }
  return Decimal.max(0, d(sale.totalDzd).minus(getSaleProductRevenueDzd(sale)));
}

export function computeSaleItemNetRevenueDzd(
  item: {
    qty: number;
    returnedQty?: number | null;
    lineTotalDzd: NumericLike;
  },
  sale?: {
    subtotalDzd?: NumericLike | null;
    discountDzd?: NumericLike | null;
    totalDzd: NumericLike;
  }
): Decimal {
  if (item.qty <= 0) return new Decimal(0);
  const netQty = Math.max(0, item.qty - Math.max(0, item.returnedQty || 0));
  if (netQty <= 0) return new Decimal(0);

  const proportionalLine = d(item.lineTotalDzd).times(netQty).div(item.qty);
  if (!sale || sale.subtotalDzd === undefined || sale.subtotalDzd === null) {
    return proportionalLine.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }

  const subtotal = d(sale.subtotalDzd);
  if (subtotal.lte(0)) {
    return proportionalLine.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }
  const discountRatio = getSaleProductRevenueDzd(sale).div(subtotal);
  return proportionalLine.times(discountRatio).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export interface AccountingInput {
  sales: Array<{
    subtotalDzd?: NumericLike | null;
    discountDzd?: NumericLike | null;
    totalDzd: NumericLike;
    paidDzd: NumericLike;
    remainingDzd: NumericLike;
    totalCogsDzd: NumericLike;
  }>;
  saleReturns: Array<{
    refundAmountDzd: NumericLike;
    cogsReversedDzd: NumericLike;
  }>;
  purchases: Array<{
    totalDzd: NumericLike;
    paidDzd: NumericLike;
    remainingDzd: NumericLike;
    status: string;
  }>;
  payments: Array<{
    direction: string;
    amountDzd: NumericLike;
    isReversed: boolean;
  }>;
  expenses: Array<{
    amountDzd: NumericLike;
    isReversed: boolean;
  }>;
  batches: Array<{
    remainingQty: number;
    landedUnitCostDzd: NumericLike;
  }>;
}

export interface AccountingSummary {
  chiffreAffaires: number;
  totalReturns: number;
  netSales: number;
  totalCogs: number;
  grossProfit: number;
  totalExpenses: number;
  netProfit: number;
  totalDeliveryFees: number;
  purchaseCosts: number;
  paymentsReceived: number;
  paymentsOutgoing: number;
  cashFlow: number;
  customerDebts: number;
  supplierDebts: number;
  inventoryValuation: number;
}

export function computeAccountingSummary(input: AccountingInput): AccountingSummary {
  // Exclude pass-through delivery fees (belonging to delivery company) from store sales & profit
  const grossSales = input.sales.reduce(
    (acc, s) => acc.plus(getSaleProductRevenueDzd(s)),
    new Decimal(0)
  );
  const totalDeliveryFees = input.sales.reduce(
    (acc, s) => acc.plus(getSaleDeliveryFeeDzd(s)),
    new Decimal(0)
  );
  const totalReturns = input.saleReturns.reduce((acc, r) => acc.plus(d(r.refundAmountDzd)), new Decimal(0));
  const netSales = grossSales.minus(totalReturns);

  const grossCogs = input.sales.reduce((acc, s) => acc.plus(d(s.totalCogsDzd)), new Decimal(0));
  const reversedCogs = input.saleReturns.reduce((acc, r) => acc.plus(d(r.cogsReversedDzd)), new Decimal(0));
  const netCogs = grossCogs.minus(reversedCogs);

  const grossProfit = netSales.minus(netCogs);

  const totalExpenses = input.expenses
    .filter((e) => !e.isReversed)
    .reduce((acc, e) => acc.plus(d(e.amountDzd)), new Decimal(0));

  const netProfit = grossProfit.minus(totalExpenses);

  const activePurchases = input.purchases.filter((p) => p.status !== 'CANCELLED');
  const purchaseCosts = activePurchases.reduce((acc, p) => acc.plus(d(p.totalDzd)), new Decimal(0));

  const activePayments = input.payments.filter((p) => !p.isReversed);
  const paymentsReceived = activePayments
    .filter((p) => p.direction === 'INCOMING')
    .reduce((acc, p) => acc.plus(d(p.amountDzd)), new Decimal(0));

  const supplierPaymentsOut = activePayments
    .filter((p) => p.direction === 'OUTGOING')
    .reduce((acc, p) => acc.plus(d(p.amountDzd)), new Decimal(0));

  const paymentsOutgoing = supplierPaymentsOut.plus(totalExpenses);
  const cashFlow = paymentsReceived.minus(paymentsOutgoing);

  const customerDebts = input.sales.reduce(
    (acc, s) => acc.plus(Decimal.max(0, d(s.remainingDzd))),
    new Decimal(0)
  );
  const supplierDebts = activePurchases.reduce(
    (acc, p) => acc.plus(Decimal.max(0, d(p.remainingDzd))),
    new Decimal(0)
  );

  const inventoryValuation = input.batches.reduce(
    (acc, b) => acc.plus(d(b.landedUnitCostDzd).times(Math.max(0, b.remainingQty))),
    new Decimal(0)
  );

  return {
    chiffreAffaires: roundMoney(grossSales),
    totalReturns: roundMoney(totalReturns),
    netSales: roundMoney(netSales),
    totalCogs: roundMoney(netCogs),
    grossProfit: roundMoney(grossProfit),
    totalExpenses: roundMoney(totalExpenses),
    netProfit: roundMoney(netProfit),
    totalDeliveryFees: roundMoney(totalDeliveryFees),
    purchaseCosts: roundMoney(purchaseCosts),
    paymentsReceived: roundMoney(paymentsReceived),
    paymentsOutgoing: roundMoney(paymentsOutgoing),
    cashFlow: roundMoney(cashFlow),
    customerDebts: roundMoney(customerDebts),
    supplierDebts: roundMoney(supplierDebts),
    inventoryValuation: roundMoney(inventoryValuation),
  };
}
