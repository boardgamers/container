/**
 * Tunable, JSON-serializable heuristic & search parameters for the Container bot.
 * Every weight has an explicit dollar-equivalent or search-budget meaning so
 * parameters can be inspected, compared across presets, and tuned via the arena.
 */
export interface BotParams {
    // --- State Evaluation (in dollar-equivalents) ---
    /** Value of $1 liquid cash early vs late (early cash enables compounding). */
    cashWeightEarly: number;
    cashWeightLate: number;
    /** Penalty per dollar below `workingCashFloor` early/mid game. */
    lowCashPenalty: number;
    workingCashFloor: number;

    /** Weight on exact island score (1.0 = face value at game end). */
    islandScoreWeight: number;
    /** Progress bonus for having distinct colors on island toward the 5-color bonus (scaled by bonusColor count). */
    fiveSetProgressBonus: number;
    /** Extra bonus when our ship holds cargo that completes or advances the 5-color set. */
    fiveSetShipSynergyBonus: number;

    /** Discount applied to expected ship auction / island EV before sailing to Island. */
    shipCargoDiscount: number;
    /** Bonus per additional container on ship (encourages filling 3-5 cargo before sailing). */
    shipBatchBonus: number;
    /** Small bonus for being at OpenSea with cargo (1 action away from Island) vs docked at a harbor. */
    shipOpenSeaReadyBonus: number;

    /** Value multiplier on warehouse container price/market value (decays toward $2 liquidation at endgame). */
    warehouseInventoryWeight: number;
    /** Value multiplier on factory container price/market value (decays toward $0 at endgame). */
    factoryInventoryWeight: number;

    /** Amortized dollar value of owning factories (per factory beyond 1, scaled by remaining rounds). */
    factoryInfraPerRound: number;
    /** Bonus for owning a factory in a low-competition color. */
    factoryMonopolyBonus: number;
    /** Amortized dollar value of owning warehouses (per warehouse beyond 1, scaled by remaining rounds). */
    warehouseInfraPerRound: number;

    /** Effective dollar penalty per unpaid loan (principal $11 + expected remaining interest). */
    loanPrincipalPenalty: number;
    /** Interest multiplier per estimated remaining round (classic only; 0 in Offshore). */
    loanInterestPerRound: number;

    /** Weight on negative relative-score gap against the strongest opponent (prevents kingmaking / feeding leader). */
    opponentLeadWeight: number;

    // --- Auction & Bidding Strategy ---
    /** Target fraction of own marginal island value to bid in early/mid vs endgame. */
    bidValueFractionEarly: number;
    bidValueFractionLate: number;
    /** Hard cap on bid as fraction of own marginal value (remember: auctioneer gets 2x our bid!). */
    bidHardCapFraction: number;
    /** Extra premium when we are trying to deny a clear leader or win a 5-color set. */
    bidDenialWeight: number;
    /** Weight on opponent surplus when deciding Accept vs Decline as auctioneer. */
    acceptOpponentSurplusWeight: number;

    // --- Pricing Strategy ---
    /** Target factory price bias (-0.5 cheaper / faster turnover, +0.5 pricier). */
    factoryPriceBias: number;
    /** Target warehouse markup above average factory cost. */
    warehousePriceBias: number;

    // --- Search Budget (deterministic, node-capped) ---
    /** Maximum engine clones / nodes expanded during within-turn beam search. */
    maxSearchNodes: number;
    /** Beam width kept at each step of a turn. */
    beamWidth: number;
    /** Maximum steps searched within a single turn (covers 2 actions + chained free buys/produces/arranges). */
    maxTurnDepth: number;
    /** Small deterministic tie-break jitter amplitude (in dollars) to avoid rigid ties. */
    tieBreakJitter: number;
}

export const DEFAULT_PARAMS: BotParams = {
    cashWeightEarly: 1.05,
    cashWeightLate: 1.0,
    lowCashPenalty: 0.22,
    workingCashFloor: 4,

    islandScoreWeight: 1.0,
    fiveSetProgressBonus: 1.6,
    fiveSetShipSynergyBonus: 1.3,

    shipCargoDiscount: 0.84,
    shipBatchBonus: 1.35,
    shipOpenSeaReadyBonus: 1.0,

    warehouseInventoryWeight: 0.96,
    factoryInventoryWeight: 0.92,

    factoryInfraPerRound: 0.92,
    factoryMonopolyBonus: 1.5,
    warehouseInfraPerRound: 0.78,

    loanPrincipalPenalty: 11.0,
    loanInterestPerRound: 0.7,

    opponentLeadWeight: 0.12,

    bidValueFractionEarly: 0.64,
    bidValueFractionLate: 0.82,
    bidHardCapFraction: 0.9,
    bidDenialWeight: 0.18,
    acceptOpponentSurplusWeight: 0.35,

    factoryPriceBias: -0.25,
    warehousePriceBias: 0.0,

    maxSearchNodes: 72,
    beamWidth: 7,
    maxTurnDepth: 8,
    tieBreakJitter: 0.03,
};

export const BALANCED_PARAMS: BotParams = { ...DEFAULT_PARAMS };

export const SHIPPER_PARAMS: BotParams = {
    ...DEFAULT_PARAMS,
    shipCargoDiscount: 0.94,
    shipBatchBonus: 1.5,
    warehouseInfraPerRound: 1.15,
    factoryInfraPerRound: 0.95,
    bidValueFractionEarly: 0.5,
    bidValueFractionLate: 0.74,
};

export const PRODUCER_PARAMS: BotParams = {
    ...DEFAULT_PARAMS,
    factoryInfraPerRound: 1.55,
    factoryMonopolyBonus: 2.4,
    factoryInventoryWeight: 0.75,
    factoryPriceBias: -0.2,
    warehouseInfraPerRound: 0.85,
};

export const AGGRESSIVE_BIDDER_PARAMS: BotParams = {
    ...DEFAULT_PARAMS,
    bidValueFractionEarly: 0.66,
    bidValueFractionLate: 0.84,
    bidHardCapFraction: 0.92,
    islandScoreWeight: 1.08,
    fiveSetProgressBonus: 2.0,
};

export const BOT_PRESETS: Record<string, BotParams> = {
    balanced: BALANCED_PARAMS,
    shipper: SHIPPER_PARAMS,
    producer: PRODUCER_PARAMS,
    bidder: AGGRESSIVE_BIDDER_PARAMS,
};
