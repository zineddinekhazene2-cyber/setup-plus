import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateProductPricing } from './pricing';

test('DIRECT mode calculates landed cost, profit margin, break-even, and suggested price accurately', () => {
  const res = calculateProductPricing({
    mode: 'DIRECT',
    purchasePriceDzd: 1000,
    shippingAndImportPerUnitDzd: 150,
    packagingCostDzd: 50,
    otherCostsDzd: 0,
    sellingPriceDzd: 2000,
    targetProfitMarginPct: 25,
  });

  assert.equal(res.totalLandedCostDzd, 1200);
  assert.equal(res.totalCostPerDeliveredDzd, 1200);
  assert.equal(res.profitBeforeAdsDzd, 800);
  assert.equal(res.netProfitPerDeliveredOrderDzd, 800);
  assert.equal(res.profitMarginPct, 40);
  assert.equal(res.breakEvenPriceDzd, 1200);
  // 1200 / (1 - 0.25) = 1600
  assert.equal(res.suggestedSellingPriceDzd, 1600);
  assert.equal(res.roas, null);
  assert.equal(res.evaluationStatus, 'PROFITABLE');
  assert.ok(res.reasons.includes('HEALTHY_MARGIN'));
});

test('ADS_COD mode allocates ad spend, confirmation, and return costs per delivered order', () => {
  // 100 orders received, 70% confirmed = 70, 50% delivered = 35 delivered, 35 returned
  const res = calculateProductPricing({
    mode: 'ADS_COD',
    purchasePriceDzd: 1500,
    shippingAndImportPerUnitDzd: 200,
    packagingCostDzd: 100,
    sellingPriceDzd: 4500,
    advertisingBudgetDzd: 35000,
    ordersReceived: 100,
    confirmationRatePct: 70,
    deliverySuccessRatePct: 50,
    confirmationCostDzd: 100,
    deliverySubsidyDzd: 200,
    returnCostDzd: 400,
    targetProfitMarginPct: 20,
  });

  // Total landed cost = 1500 + 200 + 100 = 1800
  assert.equal(res.totalLandedCostDzd, 1800);
  assert.equal(res.confirmedOrders, 70);
  assert.equal(res.deliveredOrders, 35);
  assert.equal(res.returnedOrders, 35);
  // Ad cost / received = 350, Ad cost / delivered = 1000
  assert.equal(res.adCostPerReceivedOrderDzd, 350);
  assert.equal(res.adCostPerDeliveredOrderDzd, 1000);
  // Confirmation / delivered = 100 / 0.5 = 200
  assert.equal(res.confirmationCostPerDeliveredDzd, 200);
  // Return / delivered = 400 * 0.5 / 0.5 = 400
  assert.equal(res.returnCostPerDeliveredDzd, 400);
  assert.equal(res.deliverySubsidyPerDeliveredDzd, 200);
  // Non-ad cost = 1800 + 200 + 200 + 400 = 2600 -> Profit before ads = 1900
  assert.equal(res.profitBeforeAdsDzd, 1900);
  // Net profit = 4500 - 3600 = 900 -> Margin = 20%
  assert.equal(res.netProfitPerDeliveredOrderDzd, 900);
  assert.equal(res.profitMarginPct, 20);
  assert.equal(res.roas, 4.5);
  assert.equal(res.maxAffordableAdCostDzd, 1900);
  // CPL = 1900 * 0.35 = 665
  assert.equal(res.maxAffordableCplDzd, 665);
  assert.equal(res.evaluationStatus, 'PROFITABLE');
});

test('LOSS_MAKING and BREAK_EVEN classifications respect custom thresholds and explain reasons', () => {
  const loss = calculateProductPricing({
    mode: 'ADS_COD',
    purchasePriceDzd: 2100,
    shippingAndImportPerUnitDzd: 100,
    packagingCostDzd: 50,
    sellingPriceDzd: 2800,
    advertisingBudgetDzd: 10000,
    ordersReceived: 20,
    confirmationRatePct: 50,
    deliverySuccessRatePct: 50,
    returnCostDzd: 600,
    thresholds: {
      profitableThresholdPct: 30,
      lowMarginThresholdPct: 10,
      breakEvenTolerancePct: 2,
    },
  });

  assert.equal(loss.evaluationStatus, 'LOSS_MAKING');
  assert.equal(loss.requiresPriceReview, true);
  assert.ok(loss.reasons.includes('HIGH_PURCHASE_COST'));
  assert.ok(loss.reasons.includes('HIGH_AD_COST'));
  assert.ok(loss.reasons.includes('LOW_DELIVERY_RATE'));
  assert.ok(loss.reasons.includes('LOW_CONFIRMATION_RATE'));

  const breakEven = calculateProductPricing({
    mode: 'DIRECT',
    purchasePriceDzd: 1000,
    shippingAndImportPerUnitDzd: 0,
    packagingCostDzd: 0,
    sellingPriceDzd: 1015,
    thresholds: {
      profitableThresholdPct: 20,
      lowMarginThresholdPct: 5,
      breakEvenTolerancePct: 2,
    },
  });
  assert.equal(breakEven.evaluationStatus, 'BREAK_EVEN');
});

test('ADS_COD flags missingFunnelData when delivery rate is 0% even with zero ad budget if funnel costs exist', () => {
  const zeroDelivery = calculateProductPricing({
    mode: 'ADS_COD',
    purchasePriceDzd: 1000,
    shippingAndImportPerUnitDzd: 0,
    packagingCostDzd: 0,
    sellingPriceDzd: 2500,
    advertisingBudgetDzd: 0,
    ordersReceived: 20,
    confirmationRatePct: 70,
    deliverySuccessRatePct: 0,
    confirmationCostDzd: 100,
    returnCostDzd: 300,
  });

  assert.ok(zeroDelivery.reasons.includes('MISSING_FUNNEL_DATA'));
  assert.ok(zeroDelivery.reasons.includes('LOW_DELIVERY_RATE'));
});
