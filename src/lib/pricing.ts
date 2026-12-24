import Decimal from 'decimal.js';

export type PricingMode = 'DIRECT' | 'ADS_COD';

export type EvaluationStatus = 'PROFITABLE' | 'LOW_MARGIN' | 'BREAK_EVEN' | 'LOSS_MAKING';

export type EvaluationReasonCode =
  | 'HIGH_PURCHASE_COST'
  | 'HIGH_AD_COST'
  | 'LOW_SELLING_PRICE'
  | 'HIGH_RETURN_COST'
  | 'LOW_DELIVERY_RATE'
  | 'LOW_CONFIRMATION_RATE'
  | 'MISSING_FUNNEL_DATA'
  | 'HEALTHY_MARGIN';

export interface PricingThresholds {
  profitableThresholdPct: number;
  lowMarginThresholdPct: number;
  breakEvenTolerancePct: number;
}

export interface PricingSettings extends PricingThresholds {
  defaultPackagingCostDzd: number;
  defaultTargetMarginPct: number;
}

export const DEFAULT_PRICING_SETTINGS: PricingSettings = {
  defaultPackagingCostDzd: 0,
  defaultTargetMarginPct: 30,
  profitableThresholdPct: 20,
  lowMarginThresholdPct: 5,
  breakEvenTolerancePct: 1,
};

export interface PricingCalculationInput {
  mode: PricingMode;
  purchasePriceDzd: number | string;
  shippingAndImportPerUnitDzd: number | string;
  packagingCostDzd: number | string;
  sellingPriceDzd: number | string;
  otherCostsDzd?: number | string;
  // ADS_COD funnel inputs
  advertisingBudgetDzd?: number | string;
  ordersReceived?: number;
  confirmationRatePct?: number | string;
  deliverySuccessRatePct?: number | string;
  confirmationCostDzd?: number | string;
  deliverySubsidyDzd?: number | string;
  returnCostDzd?: number | string;
  // Targets & thresholds
  targetProfitMarginPct?: number | string;
  thresholds?: Partial<PricingThresholds>;
}

export interface PricingCalculationResult {
  mode: PricingMode;
  totalLandedCostDzd: number;
  otherCostsDzd: number;
  confirmedOrders: number;
  deliveredOrders: number;
  returnedOrders: number;
  adCostPerReceivedOrderDzd: number;
  adCostPerDeliveredOrderDzd: number;
  confirmationCostPerDeliveredDzd: number;
  deliverySubsidyPerDeliveredDzd: number;
  returnCostPerDeliveredDzd: number;
  totalCostPerDeliveredDzd: number;
  profitBeforeAdsDzd: number;
  netProfitPerDeliveredOrderDzd: number;
  profitMarginPct: number;
  breakEvenPriceDzd: number;
  suggestedSellingPriceDzd: number | null;
  maxAffordableAdCostDzd: number;
  maxAffordableCplDzd: number;
  roas: number | null;
  breakEvenRoas: number | null;
  evaluationStatus: EvaluationStatus;
  reasons: EvaluationReasonCode[];
  requiresPriceReview: boolean;
}

function dec(v: number | string | undefined | null): Decimal {
  if (v === undefined || v === null || v === '') return new Decimal(0);
  const parsed = new Decimal(v);
  return parsed.isFinite() ? parsed : new Decimal(0);
}

function r2(v: Decimal): number {
  return Number(v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber());
}

function clampPct(v: Decimal, min = 0, max = 100): Decimal {
  if (v.lt(min)) return new Decimal(min);
  if (v.gt(max)) return new Decimal(max);
  return v;
}

/**
 * Pure, exact product pricing & profitability calculator inspired by Ilyes Derradji's methodology.
 * Supports:
 * - DIRECT mode (no ads, no COD funnel)
 * - ADS_COD mode (ad budget allocated per delivered order using confirmation & delivery success rates)
 */
export function calculateProductPricing(input: PricingCalculationInput): PricingCalculationResult {
  const mode: PricingMode = input.mode === 'ADS_COD' ? 'ADS_COD' : 'DIRECT';

  const purchasePrice = Decimal.max(0, dec(input.purchasePriceDzd));
  const shippingAndImport = Decimal.max(0, dec(input.shippingAndImportPerUnitDzd));
  const packagingCost = Decimal.max(0, dec(input.packagingCostDzd));
  const otherCosts = Decimal.max(0, dec(input.otherCostsDzd));
  const sellingPrice = Decimal.max(0, dec(input.sellingPriceDzd));

  const totalLandedCost = purchasePrice.plus(shippingAndImport).plus(packagingCost);

  const targetMarginPct = clampPct(dec(input.targetProfitMarginPct ?? DEFAULT_PRICING_SETTINGS.defaultTargetMarginPct), 0, 95);
  const targetMarginRatio = targetMarginPct.div(100);

  const profitableThreshold = dec(
    input.thresholds?.profitableThresholdPct ?? DEFAULT_PRICING_SETTINGS.profitableThresholdPct
  );
  const lowMarginThreshold = dec(
    input.thresholds?.lowMarginThresholdPct ?? DEFAULT_PRICING_SETTINGS.lowMarginThresholdPct
  );
  const breakEvenTol = Decimal.max(
    0,
    dec(input.thresholds?.breakEvenTolerancePct ?? DEFAULT_PRICING_SETTINGS.breakEvenTolerancePct)
  );

  let confirmedOrders = new Decimal(0);
  let deliveredOrders = new Decimal(0);
  let returnedOrders = new Decimal(0);
  let adCostPerReceived = new Decimal(0);
  let adCostPerDelivered = new Decimal(0);
  let confirmationCostPerDelivered = new Decimal(0);
  let deliverySubsidyPerDelivered = new Decimal(0);
  let returnCostPerDelivered = new Decimal(0);
  let effectiveFunnelRate = new Decimal(1);
  let missingFunnelData = false;

  const confirmRatePct = clampPct(dec(input.confirmationRatePct ?? 70), 0, 100);
  const deliveryRatePct = clampPct(dec(input.deliverySuccessRatePct ?? 70), 0, 100);
  const confirmRate = confirmRatePct.div(100);
  const deliveryRate = deliveryRatePct.div(100);

  if (mode === 'ADS_COD') {
    const adBudget = Decimal.max(0, dec(input.advertisingBudgetDzd));
    const ordersRec = Math.max(0, Math.floor(Number(input.ordersReceived || 0)));
    const confirmCost = Decimal.max(0, dec(input.confirmationCostDzd));
    const deliverySub = Decimal.max(0, dec(input.deliverySubsidyDzd));
    const returnCost = Decimal.max(0, dec(input.returnCostDzd));

    deliverySubsidyPerDelivered = deliverySub;
    effectiveFunnelRate = confirmRate.times(deliveryRate);

    if (ordersRec > 0 && effectiveFunnelRate.gt(0)) {
      confirmedOrders = new Decimal(ordersRec).times(confirmRate);
      deliveredOrders = confirmedOrders.times(deliveryRate);
      returnedOrders = confirmedOrders.minus(deliveredOrders);

      if (adBudget.gt(0)) {
        adCostPerReceived = adBudget.div(ordersRec);
        adCostPerDelivered = adBudget.div(deliveredOrders);
      }
    } else if (adBudget.gt(0) || confirmCost.gt(0) || returnCost.gt(0) || ordersRec === 0) {
      missingFunnelData =
        (adBudget.gt(0) && ordersRec === 0) ||
        (effectiveFunnelRate.lte(0) && (adBudget.gt(0) || confirmCost.gt(0) || returnCost.gt(0)));
    }

    if (deliveryRate.gt(0)) {
      confirmationCostPerDelivered = confirmCost.div(deliveryRate);
      returnCostPerDelivered = returnCost.times(new Decimal(1).minus(deliveryRate)).div(deliveryRate);
    }
  }

  const nonAdCosts = totalLandedCost
    .plus(otherCosts)
    .plus(confirmationCostPerDelivered)
    .plus(deliverySubsidyPerDelivered)
    .plus(returnCostPerDelivered);

  const profitBeforeAds = sellingPrice.minus(nonAdCosts);
  const totalCostPerDelivered = nonAdCosts.plus(adCostPerDelivered);
  const netProfitPerDelivered = sellingPrice.minus(totalCostPerDelivered);

  const profitMarginPct = sellingPrice.gt(0)
    ? netProfitPerDelivered.div(sellingPrice).times(100)
    : netProfitPerDelivered.lt(0)
    ? new Decimal(-100)
    : new Decimal(0);

  const breakEvenPrice = totalCostPerDelivered;
  const suggestedSellingPrice = targetMarginRatio.lt(1)
    ? totalCostPerDelivered.div(new Decimal(1).minus(targetMarginRatio))
    : null;

  // Max affordable ad cost per delivered order (break-even ad budget)
  const maxAffordableAdCost = Decimal.max(0, profitBeforeAds);
  const maxAffordableCpl = mode === 'ADS_COD' ? maxAffordableAdCost.times(effectiveFunnelRate) : new Decimal(0);

  let roas: number | null = null;
  let breakEvenRoas: number | null = null;

  if (mode === 'ADS_COD' && adCostPerDelivered.gt(0) && sellingPrice.gt(0)) {
    roas = r2(sellingPrice.div(adCostPerDelivered));
  }
  if (mode === 'ADS_COD' && profitBeforeAds.gt(0) && sellingPrice.gt(0)) {
    breakEvenRoas = r2(sellingPrice.div(profitBeforeAds));
  }

  // Customizable evaluation classification
  let evaluationStatus: EvaluationStatus;
  if (
    profitMarginPct.lt(breakEvenTol.negated()) ||
    (netProfitPerDelivered.lt(0) && profitMarginPct.abs().gt(breakEvenTol))
  ) {
    evaluationStatus = 'LOSS_MAKING';
  } else if (profitMarginPct.abs().lte(breakEvenTol)) {
    evaluationStatus = 'BREAK_EVEN';
  } else if (
    profitMarginPct.lt(profitableThreshold) ||
    profitMarginPct.lt(lowMarginThreshold)
  ) {
    evaluationStatus = 'LOW_MARGIN';
  } else {
    evaluationStatus = 'PROFITABLE';
  }

  // Reasons explaining the evaluation
  const reasons: EvaluationReasonCode[] = [];
  if (missingFunnelData) {
    reasons.push('MISSING_FUNNEL_DATA');
  }
  if (sellingPrice.gt(0) && totalLandedCost.div(sellingPrice).gte(0.72)) {
    reasons.push('HIGH_PURCHASE_COST');
  }
  if (mode === 'ADS_COD' && adCostPerDelivered.gt(0)) {
    if (
      (sellingPrice.gt(0) && adCostPerDelivered.div(sellingPrice).gte(0.25)) ||
      adCostPerDelivered.gt(maxAffordableAdCost)
    ) {
      reasons.push('HIGH_AD_COST');
    }
  }
  if (mode === 'ADS_COD' && sellingPrice.gt(0) && returnCostPerDelivered.div(sellingPrice).gte(0.08)) {
    reasons.push('HIGH_RETURN_COST');
  }
  if (mode === 'ADS_COD' && deliveryRatePct.lt(60)) {
    reasons.push('LOW_DELIVERY_RATE');
  }
  if (mode === 'ADS_COD' && confirmRatePct.lt(55)) {
    reasons.push('LOW_CONFIRMATION_RATE');
  }
  if (
    (evaluationStatus === 'LOSS_MAKING' || evaluationStatus === 'BREAK_EVEN' || evaluationStatus === 'LOW_MARGIN') &&
    (suggestedSellingPrice === null || sellingPrice.lt(suggestedSellingPrice))
  ) {
    reasons.push('LOW_SELLING_PRICE');
  }
  if (evaluationStatus === 'PROFITABLE' && reasons.length === 0) {
    reasons.push('HEALTHY_MARGIN');
  }

  const requiresPriceReview =
    evaluationStatus === 'LOSS_MAKING' ||
    evaluationStatus === 'BREAK_EVEN' ||
    evaluationStatus === 'LOW_MARGIN' ||
    profitMarginPct.lt(lowMarginThreshold);

  return {
    mode,
    totalLandedCostDzd: r2(totalLandedCost),
    otherCostsDzd: r2(otherCosts),
    confirmedOrders: r2(confirmedOrders),
    deliveredOrders: r2(deliveredOrders),
    returnedOrders: r2(returnedOrders),
    adCostPerReceivedOrderDzd: r2(adCostPerReceived),
    adCostPerDeliveredOrderDzd: r2(adCostPerDelivered),
    confirmationCostPerDeliveredDzd: r2(confirmationCostPerDelivered),
    deliverySubsidyPerDeliveredDzd: r2(deliverySubsidyPerDelivered),
    returnCostPerDeliveredDzd: r2(returnCostPerDelivered),
    totalCostPerDeliveredDzd: r2(totalCostPerDelivered),
    profitBeforeAdsDzd: r2(profitBeforeAds),
    netProfitPerDeliveredOrderDzd: r2(netProfitPerDelivered),
    profitMarginPct: r2(profitMarginPct),
    breakEvenPriceDzd: r2(breakEvenPrice),
    suggestedSellingPriceDzd: suggestedSellingPrice ? r2(suggestedSellingPrice) : null,
    maxAffordableAdCostDzd: r2(maxAffordableAdCost),
    maxAffordableCplDzd: r2(maxAffordableCpl),
    roas,
    breakEvenRoas,
    evaluationStatus,
    reasons,
    requiresPriceReview,
  };
}
