import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocatePurchaseLandedCosts,
  computeAccountingSummary,
  computeSaleItemNetRevenueDzd,
  d,
  pickFefoBatches,
  reconcileReturnLineRefunds,
  toLocalDateKey,
  toLocalMonthKey,
} from './money';

test('allocatePurchaseLandedCosts distributes foreign currency and extra fees cleanly', () => {
  const result = allocatePurchaseLandedCosts({
    items: [
      { variantId: 1, qty: 10, unitPriceForeign: '10.00', batchCode: 'B1' },
      { variantId: 2, qty: 20, unitPriceForeign: '15.00', batchCode: 'B2' },
    ],
    exchangeRateUsed: '245',
    shippingCostDzd: '5000',
    transportCostDzd: '2000',
    extraFeesDzd: '1000',
  });

  // 10*10 + 20*15 = 400 USD * 245 = 98,000 DZD + 8,000 extra = 106,000 DZD
  assert.equal(result.subtotalForeign, '400.0000');
  assert.equal(result.subtotalDzd, '98000.00');
  assert.equal(result.totalDzd, '106000.00');

  const item1Total = Number(result.items[0].lineTotalDzd);
  const item2Total = Number(result.items[1].lineTotalDzd);
  assert.equal(item1Total + item2Total, 106000);
  // Item 1 is 25% of subtotal -> 24,500 + 2,000 = 26,500 -> 2,650 DZD/unit
  assert.equal(result.items[0].allocatedExtraDzd, '2000.00');
  assert.equal(result.items[0].landedUnitCostDzd, '2650.0000');
});

test('pickFefoBatches selects earliest expiring batch first and rejects overselling', () => {
  const batches = [
    {
      id: 10,
      remainingQty: 5,
      expiryDate: '2027-08-01T00:00:00Z',
      receivedAt: '2026-01-01T00:00:00Z',
      landedUnitCostDzd: '1200',
    },
    {
      id: 11,
      remainingQty: 4,
      expiryDate: '2027-02-01T00:00:00Z',
      receivedAt: '2026-02-01T00:00:00Z',
      landedUnitCostDzd: '1100',
    },
    {
      id: 12,
      remainingQty: 10,
      expiryDate: null,
      receivedAt: '2025-12-01T00:00:00Z',
      landedUnitCostDzd: '1000',
    },
  ];

  const slices = pickFefoBatches(batches, 6);
  assert.deepEqual(slices, [
    { batchId: 11, qty: 4, unitCostDzd: '1100.0000' },
    { batchId: 10, qty: 2, unitCostDzd: '1200.0000' },
  ]);

  assert.throws(() => pickFefoBatches(batches, 25), /Insufficient stock/);
});

test('computeAccountingSummary separates sales, gross profit, net profit, debts, and cash flow', () => {
  const summary = computeAccountingSummary({
    sales: [
      { totalDzd: '10000', paidDzd: '6000', remainingDzd: '4000', totalCogsDzd: '6500' },
      { totalDzd: '5000', paidDzd: '5000', remainingDzd: '0', totalCogsDzd: '3000' },
    ],
    saleReturns: [
      { refundAmountDzd: '2000', cogsReversedDzd: '1300' },
    ],
    purchases: [
      { totalDzd: '20000', paidDzd: '12000', remainingDzd: '8000', status: 'RECEIVED' },
      { totalDzd: '5000', paidDzd: '0', remainingDzd: '5000', status: 'CANCELLED' },
    ],
    payments: [
      { direction: 'INCOMING', amountDzd: '11000', isReversed: false },
      { direction: 'OUTGOING', amountDzd: '12000', isReversed: false },
      { direction: 'INCOMING', amountDzd: '9999', isReversed: true },
    ],
    expenses: [
      { amountDzd: '1500', isReversed: false },
      { amountDzd: '500', isReversed: true },
    ],
    batches: [
      { remainingQty: 8, landedUnitCostDzd: '1250' },
    ],
  });

  assert.equal(summary.chiffreAffaires, 15000);
  assert.equal(summary.netSales, 13000);
  assert.equal(summary.totalCogs, 8200);
  assert.equal(summary.grossProfit, 4800);
  assert.equal(summary.totalExpenses, 1500);
  assert.equal(summary.netProfit, 3300);
  assert.equal(summary.purchaseCosts, 20000);
  assert.equal(summary.paymentsReceived, 11000);
  assert.equal(summary.paymentsOutgoing, 13500);
  assert.equal(summary.cashFlow, -2500);
  assert.equal(summary.customerDebts, 4000);
  assert.equal(summary.supplierDebts, 8000);
  assert.equal(summary.inventoryValuation, 10000);
});

test('computeSaleItemNetRevenueDzd scales line revenue for partial returns and sale-level discounts', () => {
  // 2 units at 5000 = 10000 subtotal, 1000 discount (10% off) -> net 9000; 1 unit returned -> net 4500
  const partialDiscounted = computeSaleItemNetRevenueDzd(
    { qty: 2, returnedQty: 1, lineTotalDzd: '10000' },
    { subtotalDzd: '10000', discountDzd: '1000', totalDzd: '9000' }
  );
  assert.equal(partialDiscounted.toFixed(2), '4500.00');

  // Fully returned item yields 0
  const fullReturn = computeSaleItemNetRevenueDzd(
    { qty: 3, returnedQty: 3, lineTotalDzd: '9000' },
    { subtotalDzd: '9000', discountDzd: '0', totalDzd: '9000' }
  );
  assert.equal(fullReturn.toFixed(2), '0.00');

  // Partial return without discount
  const partialNoDiscount = computeSaleItemNetRevenueDzd(
    { qty: 4, returnedQty: 1, lineTotalDzd: '8000' },
    { subtotalDzd: '8000', discountDzd: '0', totalDzd: '8000' }
  );
  assert.equal(partialNoDiscount.toFixed(2), '6000.00');
});

test('computeAccountingSummary excludes reversed cancelled purchase deposits and deducts cash return refunds', () => {
  const summary = computeAccountingSummary({
    sales: [
      { subtotalDzd: '10000', discountDzd: '0', totalDzd: '10000', paidDzd: '10000', remainingDzd: '0', totalCogsDzd: '6000' },
    ],
    saleReturns: [
      { refundAmountDzd: '4000', cogsReversedDzd: '2400' },
    ],
    purchases: [
      { totalDzd: '15000', paidDzd: '0', remainingDzd: '0', status: 'CANCELLED' },
    ],
    payments: [
      { direction: 'INCOMING', amountDzd: '10000', isReversed: false },
      // Customer refund paid out for the return
      { direction: 'OUTGOING', amountDzd: '4000', isReversed: false },
      // Deposit on cancelled purchase marked reversed
      { direction: 'OUTGOING', amountDzd: '5000', isReversed: true },
    ],
    expenses: [
      { amountDzd: '500', isReversed: false },
    ],
    batches: [],
  });

  assert.equal(summary.chiffreAffaires, 10000);
  assert.equal(summary.totalReturns, 4000);
  assert.equal(summary.netSales, 6000);
  assert.equal(summary.totalCogs, 3600);
  assert.equal(summary.grossProfit, 2400);
  assert.equal(summary.netProfit, 1900);
  assert.equal(summary.paymentsReceived, 10000);
  // 4000 customer refund + 500 expense (cancelled 5000 deposit excluded)
  assert.equal(summary.paymentsOutgoing, 4500);
  assert.equal(summary.cashFlow, 5500);
  assert.equal(summary.purchaseCosts, 0);
  assert.equal(summary.supplierDebts, 0);
});

test('reconcileReturnLineRefunds caps rounded discounted return lines at remaining refundable product revenue', () => {
  // 3 items of 100 DZD with 100 DZD discount -> productNet = 200.00 DZD
  // Naive rounded ratio 2/3 gives 66.67 * 3 = 200.01 DZD (0.01 overshoot!)
  const res = reconcileReturnLineRefunds({
    rawLineRefunds: [d('66.6667'), d('66.6667'), d('66.6667')],
    maxRemainingRefundable: d('200.00'),
  });
  assert.equal(res.refundTotal.toFixed(2), '200.00');
  assert.deepEqual(
    res.lineRefunds.map((v) => v.toFixed(2)),
    ['66.67', '66.67', '66.66']
  );

  // If sale was already fully refunded, remaining cap is 0
  const zeroCap = reconcileReturnLineRefunds({
    rawLineRefunds: [d('50')],
    maxRemainingRefundable: d('0'),
  });
  assert.equal(zeroCap.refundTotal.toFixed(2), '0.00');
  assert.equal(zeroCap.lineRefunds[0].toFixed(2), '0.00');
});

test('toLocalDateKey and toLocalMonthKey format using local calendar date components', () => {
  const localMidnight = new Date(2026, 11, 23, 0, 15, 0);
  assert.equal(toLocalDateKey(localMidnight), '2026-12-23');
  assert.equal(toLocalMonthKey(localMidnight), '2026-12');
});
