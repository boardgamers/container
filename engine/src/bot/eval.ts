import { ContainerColor, containerColors, GameState, Phase, ShipPosition } from '../gamestate';
import { buildGameContextIR, GameContextIR, IRProbeHint, marginalIslandValue, PlayerPublicIR } from './ir';
import { BotParams } from './params';

/**
 * Compute expected market value of a single container sitting in a factory store
 * or warehouse store, taking into account its asking price, market competition,
 * table cash liquidity, and endgame proximity.
 */
function estimateStoreSaleValue(price: number, isWarehouse: boolean, color: ContainerColor, ir: GameContextIR): number {
    const end = ir.supply.endgameProximity;
    const pipe = ir.pipeline[color];
    const liq = Math.min(1.35, Math.max(0.45, ir.tableCash.liquidityIndex));

    if (isWarehouse) {
        // Warehouse containers liquidate for $2 at game end regardless.
        // Ship containers liquidate for $3 at game end, so warehouse containers priced <= $3 are
        // risk-free for shippers even in the endgame!
        if (price <= 3) {
            const sellProb = Math.max(0.55, 0.92 - end * 0.28);
            return sellProb * price + (1 - sellProb) * 2.0;
        }
        const scarcityBoost = pipe.inSupply <= 3 ? 0.7 : pipe.inWarehouses <= 2 ? 0.35 : 0;
        const fairPrice = (3.5 + scarcityBoost) * (0.75 + 0.25 * liq);
        const overprice = Math.max(0, price - fairPrice);
        const sellProb = Math.max(0.06, Math.min(0.9, (0.9 - overprice * 0.32) * (1 - end * 0.78)));
        return sellProb * price + (1 - sellProb) * 2.0;
    }

    // Factory store containers liquidate for $0 at game end, BUT warehouse containers liquidate
    // for $2 — so factory containers priced <= $2 are risk-free for buyers even late in the game!
    if (price <= 2) {
        const sellProb = Math.max(0.52, 0.9 - end * 0.25);
        return sellProb * price;
    }
    const scarcityBoost = pipe.inSupply <= 3 ? 0.45 : pipe.inFactories <= 2 ? 0.25 : 0;
    const fairPrice = (2.35 + scarcityBoost) * (0.75 + 0.25 * liq);
    const overprice = Math.max(0, price - fairPrice);
    const sellProb = Math.max(0.04, Math.min(0.88, (0.85 - overprice * 0.38) * (1 - end * 0.85)));
    return sellProb * price;
}

/**
 * Estimate the value of cargo currently loaded on a player's ship (before arriving at Island).
 * Accounts for both accepting the highest bid (2x bid) and declining to keep the cargo ourselves,
 * plus batch efficiency and sailing distance.
 */
function evaluateShipCargo(ir: GameContextIR, params: BotParams): number {
    const s = ir.self;
    const me = ir.players[ir.viewerId];
    const cargo = me.shipCargo;
    if (cargo.length === 0) {
        // Even an empty ship is much more agile at OpenSea (1 action from any harbor) than stuck at Island!
        return me.shipPosition === ShipPosition.OpenSea && ir.supply.endgameProximity < 0.85 ? 1.1 : 0;
    }

    const end = ir.supply.endgameProximity;
    const auc = s.shipAuctionEstimate;
    const ownVal = marginalIslandValue(s.islandCounts, cargo, s.pointCard);

    // Expected auction outcome: either accept (2 * expectedHighestBid) or decline (ownVal - expectedHighestBid).
    // Include a realistic future-liquidity floor when building a load before sailing (opponents earn cash too).
    const futureFloor = cargo.length * (3.0 + 2.5 * (1 - end * 0.6));
    let auctionEV = futureFloor;
    if (auc) {
        const acceptEV = auc.expectedAcceptPayout;
        // Can we plausibly afford to decline?
        const canAffordDecline = s.maxLiquidity >= auc.expectedHighestBid;
        const declineEV = canAffordDecline ? ownVal - auc.expectedHighestBid : -999;
        auctionEV = Math.max(acceptEV, declineEV, futureFloor);
    }

    // Sailing readiness: at OpenSea, Island is 1 action away; at a harbor, 2 actions away.
    const readiness = me.shipPosition === ShipPosition.OpenSea ? params.shipOpenSeaReadyBonus : 0;

    // Batch bonus: sailing 3-5 containers amortizes the sailing actions much better than sailing 1.
    const batchBonus = cargo.length >= 2 ? (cargo.length - 1) * params.shipBatchBonus * (1 - 0.5 * end) : 0;

    // Synergy bonus if ship cargo contains colors missing from our 5-color set.
    let missingCovered = 0;
    if (!s.hasAllFiveColors && s.missingColors.length <= 2) {
        const seen = new Set<ContainerColor>();
        for (let i = 0; i < cargo.length; i++) {
            const c = cargo[i];
            if (s.islandCounts[c] === 0 && !seen.has(c)) {
                seen.add(c);
                missingCovered++;
            }
        }
    }
    const setSynergy = missingCovered * params.fiveSetShipSynergyBonus * (1 + s.islandCounts[s.bonusColor] * 0.4);

    // If the ship has already arrived at Island (triggering an immediate auction this turn),
    // realize the full expected auction value with no sailing discount (and preserve batchBonus
    // so arriving at Island is strictly rewarded over hovering at a harbor or OpenSea!).
    if (me.shipPosition === ShipPosition.Island) {
        const tinyEarlyLoadPenalty = cargo.length === 1 && end < 0.65 ? -2.5 : 0;
        return auctionEV + 3.2 + batchBonus + setSynergy + tinyEarlyLoadPenalty;
    }

    // Near endgame, if the game might end before we reach Island, blend toward $3 liquidation.
    const reachProb = end >= 0.9 ? (me.shipPosition === ShipPosition.OpenSea ? 0.65 : 0.35) : 1.0;
    const blendedEV = reachProb * (auctionEV * params.shipCargoDiscount) + (1 - reachProb) * (cargo.length * 3.0);

    return blendedEV + readiness + batchBonus + setSynergy;
}

/**
 * Evaluate how strong an opponent's position looks (strictly from public IR).
 */
function estimateOpponentStrength(opp: PlayerPublicIR, ir: GameContextIR, params: BotParams): number {
    const end = ir.supply.endgameProximity;
    const roundsLeft = ir.supply.estimatedRoundsLeft;
    const cashW = params.cashWeightEarly * (1 - end) + params.cashWeightLate * end;

    let score = opp.publicCash * cashW;
    score += opp.expectedIslandScore * params.islandScoreWeight;
    score += opp.warehouseStoreCount * (2.0 + 1.5 * (1 - end));
    score += opp.factoryStoreCount * (1.8 * (1 - end));
    // Ship cargo roughly worth ~$6-$8/container when auctioned (bank doubles bids)
    score += opp.shipCargo.length * (3.0 + 3.2 * (1 - end * 0.6));
    score += opp.bankHolding.length * 3.5;
    score += Math.max(0, opp.factories.length - 1) * params.factoryInfraPerRound * Math.min(roundsLeft, 6) * 0.7;
    score += Math.max(0, opp.warehouses - 1) * params.warehouseInfraPerRound * Math.min(roundsLeft, 6) * 0.7;
    score -=
        opp.loans *
        (params.loanPrincipalPenalty + (ir.isOffshore ? 0 : params.loanInterestPerRound * Math.min(roundsLeft, 6)));
    return score;
}

/**
 * Evaluate the current game state `G` from `playerId`'s viewpoint in dollar-equivalents.
 * Strictly secret-free: never reads opponents' hidden `pointCard`, raw `money`, or unrevealed `bid`.
 */
export function evaluateState(
    G: GameState,
    playerId: number,
    params: BotParams,
    precomputedIR?: GameContextIR,
    probeHint?: IRProbeHint
): number {
    const ir =
        precomputedIR && precomputedIR.viewerId === playerId
            ? precomputedIR
            : buildGameContextIR(G, playerId, probeHint);
    const s = ir.self;
    const me = G.players[playerId];
    const myPub = ir.players[playerId];

    // Terminal state: exact own score vs estimated opponents' scores.
    if (G.phase === Phase.GameEnd) {
        // Note: `calculateEndScore` already updated `me.money` to the exact final score.
        const myFinal = me.money;
        let bestOpp = -Infinity;
        for (let i = 0; i < ir.players.length; i++) {
            if (i === playerId) continue;
            if (ir.players[i].estimatedScore > bestOpp) bestOpp = ir.players[i].estimatedScore;
        }
        const margin = bestOpp > -Infinity ? myFinal - bestOpp : 0;
        const winBonus = margin > 0 ? 50 : margin === 0 ? 15 : -25;
        return myFinal + margin * 0.5 + winBonus;
    }

    const end = ir.supply.endgameProximity;
    const roundsLeft = ir.supply.estimatedRoundsLeft;
    const effectiveRounds = Math.min(roundsLeft, 8);

    // 1. Liquid cash + working-capital floor
    const cashW = params.cashWeightEarly * (1 - end) + params.cashWeightLate * end;
    let score = s.money * cashW;
    if (end < 0.85 && s.money < params.workingCashFloor) {
        score -= (params.workingCashFloor - s.money) * params.lowCashPenalty * (1 - end);
    }
    // Severe penalty for risking upkeep container seizure (cash < interestPerTurn in both Classic & Offshore).
    if (s.interestPerTurn > 0 && s.money < s.interestPerTurn) {
        score -= (s.interestPerTurn - s.money) * 8.0;
    }

    // 2. Island score + 5-color set progress
    score += s.islandScore * params.islandScoreWeight;
    if (!s.hasAllFiveColors) {
        const distinct = 5 - s.missingColors.length;
        if (distinct >= 3 && s.islandCounts[s.bonusColor] > 0) {
            // Closer to completing the 5-color set when holding bonusColor pieces is super valuable!
            const progress = distinct === 4 ? 1.0 : 0.4;
            score += progress * params.fiveSetProgressBonus * s.islandCounts[s.bonusColor];
        }
    }

    // 3. Ship cargo + position
    score += evaluateShipCargo(ir, params);

    // 4. Warehouse store inventory
    for (let i = 0; i < me.containersOnWarehouseStore.length; i++) {
        const item = me.containersOnWarehouseStore[i];
        const est = estimateStoreSaleValue(item.price, true, item.piece.color, ir);
        score += est * params.warehouseInventoryWeight + 2.0 * (1 - params.warehouseInventoryWeight);
    }

    // 5. Factory store inventory (liquidates to $0 at game end!)
    for (let i = 0; i < me.containersOnFactoryStore.length; i++) {
        const item = me.containersOnFactoryStore[i];
        const est = estimateStoreSaleValue(item.price, false, item.piece.color, ir);
        score += est * params.factoryInventoryWeight;
    }

    // 6. Infrastructure value (calibrated to top human winners: ~2.9 factories, ~2.0 warehouses).
    // 2nd & 3rd factories and 2nd warehouse have high ROI; 4th factory and 3rd+ warehouses diminish sharply.
    const factoryMarginalWeights = [0, 1.0, 0.72, 0.22];
    for (let f = 1; f < me.factories.length; f++) {
        const dim = factoryMarginalWeights[f] ?? 0.15;
        score += dim * params.factoryInfraPerRound * effectiveRounds;
    }
    // Factory color quality: owning a factory whose color has supply left & low competition is stronger.
    for (let i = 0; i < me.factories.length; i++) {
        const color = me.factories[i].color;
        const pipe = ir.pipeline[color];
        if (pipe.inSupply > 0) {
            const supplyFactor = Math.min(1, pipe.inSupply / Math.max(1, ir.supply.initialPerColor * 0.4));
            if (pipe.factoriesOwned === 1) {
                score += params.factoryMonopolyBonus * supplyFactor * (1 - end * 0.7);
            } else if (pipe.factoriesOwned === 2) {
                score += params.factoryMonopolyBonus * 0.35 * supplyFactor * (1 - end * 0.7);
            }
        }
    }

    const warehouseMarginalWeights = [0, 1.0, 0.4, 0.16, 0.08];
    for (let w = 1; w < me.warehouses.length; w++) {
        const dim = warehouseMarginalWeights[w] ?? 0.08;
        score += dim * params.warehouseInfraPerRound * effectiveRounds;
    }

    // Slight bonus for keeping store slots open so we can produce/buy next turn without clogging.
    if (end < 0.7) {
        if (s.freeFactorySlots === 0 && me.factories.length >= 2) score -= 1.2;
        if (s.freeWarehouseSlots === 0 && me.warehouses.length >= 2 && me.containersOnWarehouseStore.length > 0) {
            score -= 0.4;
        }
    }

    // 7. Loans penalty (interest applies in both Classic and Offshore Island)
    const interestPenalty = params.loanInterestPerRound * Math.min(roundsLeft, 7);
    score -= s.loans * (params.loanPrincipalPenalty + interestPenalty);

    // 8. Offshore Bank holdings & active escrow auctions
    if (ir.offshore) {
        const holdingCount = myPub.bankHolding.length;
        if (holdingCount > 0) {
            // Worth at least $3 liquidation, more if we can pick up & ship!
            score += holdingCount * (3.0 + 2.0 * (1 - end * 0.6));
        }
        for (const auc of ir.offshore.activeAuctions) {
            if (auc.bidder !== playerId) continue;
            if (auc.type === 'containers') {
                const lot = ir.offshore.containerLots[auc.lot];
                // Cash was already escrowed out of `me.money`; credit expected value of the lot.
                score += lot.length * (3.0 + 1.5 * (1 - end * 0.5)) * 0.7;
            } else {
                const cashPrize = ir.offshore.cashLots[auc.lot];
                // Containers are reserved; credit expected cash prize minus rough container opportunity cost.
                score += (cashPrize - auc.containerCount * 2.2) * 0.65;
            }
        }
    }

    // 9. Relative standing against the strongest opponent (anti-kingmaking)
    let bestOppScore = -Infinity;
    for (let i = 0; i < ir.players.length; i++) {
        if (i === playerId || ir.players[i].isDropped) continue;
        const oppScore = estimateOpponentStrength(ir.players[i], ir, params);
        if (oppScore > bestOppScore) bestOppScore = oppScore;
    }
    // Leader endgame closeout: when ahead and the 2nd-scarcest color is running low,
    // reward pushing the game closer to termination so rivals can't catch up.
    if (bestOppScore > -Infinity) {
        const myRawScore = score;
        score -= bestOppScore * params.opponentLeadWeight;
        const secondLeft = ir.supply.scarcestTwo[1];
        const firstLeft = ir.supply.scarcestTwo[0];
        if (myRawScore > bestOppScore && secondLeft <= 5) {
            const lead = Math.min(30, myRawScore - bestOppScore);
            score += lead * 0.16 * (1 - (firstLeft + secondLeft) / 10);
        }
    }

    return score;
}

/**
 * Compute optimal recommended factory price ($1-$4) for a color in the current market.
 */
export function recommendedFactoryPrice(color: ContainerColor, ir: GameContextIR, params: BotParams): number {
    const pipe = ir.pipeline[color];
    const liq = ir.tableCash.liquidityIndex;
    // Top human Container players price ~80% of factory containers at $2 so turnover stays high,
    // reserving $3 for genuine monopoly/scarcity in liquid markets.
    let target = 2.15 + params.factoryPriceBias;

    if (pipe.factoriesOwned <= 1 && pipe.inFactories <= 1 && liq >= 0.9) target += 0.75;
    if (pipe.inSupply <= Math.ceil(ir.supply.initialPerColor * 0.25) && liq >= 1.0) target += 0.45;
    if (liq > 1.3) target += 0.35;
    if (liq < 0.6) target -= 0.45;
    // In late/endgame, price at $2 (the risk-free warehouse liquidation price!) so buyers keep clearing stock.
    if (ir.supply.endgameProximity > 0.65) {
        return ir.self.freeFactorySlots === 0 && liq < 0.35 ? 1 : 2;
    }
    if (ir.self.freeFactorySlots === 0) target -= 0.65;

    const minPrice = ir.self.freeFactorySlots === 0 && liq < 0.5 ? 1 : 2;
    return Math.max(minPrice, Math.min(4, Math.round(target)));
}

/**
 * Compute optimal recommended warehouse price ($2-$6) for a color in the current market.
 */
export function recommendedWarehousePrice(
    color: ContainerColor,
    purchasePrice: number,
    ir: GameContextIR,
    params: BotParams
): number {
    const pipe = ir.pipeline[color];
    const liq = ir.tableCash.liquidityIndex;
    // Aim for a $1-$2 markup above factory purchase cost so shippers still profit at Island.
    let target = Math.max(3, purchasePrice + 1.4) + params.warehousePriceBias;

    if (pipe.inWarehouses === 0 && pipe.inSupply <= Math.ceil(ir.supply.initialPerColor * 0.35)) target += 0.55;
    if (liq > 1.25) target += 0.5;
    if (liq < 0.75) target -= 0.65;
    // Undercut overpriced warehouses when plenty exist.
    if (pipe.minWarehousePrice !== null && pipe.inWarehouses >= 2 && pipe.minWarehousePrice <= 4) {
        target = Math.min(target, pipe.minWarehousePrice);
    }
    // In endgame, $3 is the risk-free ship liquidation price so cargo keeps moving to Island.
    if (ir.supply.endgameProximity > 0.72) {
        return purchasePrice <= 2 ? 3 : 4;
    }
    const maxPrice = liq > 1.3 ? 6 : 5;
    return Math.max(2, Math.min(maxPrice, Math.round(target)));
}

/**
 * Score an Accept vs Decline decision as the auctioneer.
 * Returns `{ preferDecline, acceptScore, declineScore, bestAcceptBidder, needsLoanForDecline }`.
 */
export function evaluateAcceptDecline(
    G: GameState,
    playerId: number,
    ir: GameContextIR,
    params: BotParams
): {
    preferDecline: boolean;
    acceptScore: number;
    declineScore: number;
    bestAcceptBidder: number;
    needsLoanForDecline: boolean;
} {
    const me = G.players[playerId];
    const s = ir.self;
    const end = ir.supply.endgameProximity;
    const cashW = params.cashWeightEarly * (1 - end) + params.cashWeightLate * end;

    const highestBidders = G.highestBidders;
    const topBid =
        highestBidders.length > 0 ? G.players[highestBidders[0]].bid + G.players[highestBidders[0]].additionalBid : 0;

    // Pick which tied highest bidder to accept if multiple are tied:
    // accept the bidder who gets the LEAST net surplus / is NOT the leader!
    let bestAcceptBidder = highestBidders[0];
    let bestAcceptScore = -Infinity;

    for (let i = 0; i < highestBidders.length; i++) {
        const bidderId = highestBidders[i];
        const bidderPub = ir.players[bidderId];
        // Opponent's expected island value from receiving our cargo.
        let oppCargoVal = 0;
        if (ir.activeAuction) {
            const bInfo = ir.activeAuction.bidders.find((b) => b.playerId === bidderId);
            if (bInfo) oppCargoVal = bInfo.expectedMarginalValue;
        }
        const oppNetGain = oppCargoVal - topBid;
        // Slightly prefer accepting from a trailing player rather than the leader.
        const leaderPenalty = bidderPub.estimatedScore * 0.04;
        const acceptVal =
            topBid * 2 * cashW - Math.max(0, oppNetGain) * params.acceptOpponentSurplusWeight - leaderPenalty;
        if (acceptVal > bestAcceptScore) {
            bestAcceptScore = acceptVal;
            bestAcceptBidder = bidderId;
        }
    }

    // Evaluate declining: pay `topBid`, gain our exact marginal island value!
    const cargo = me.ship.containers.map((c) => c.color);
    const ownCargoVal = marginalIslandValue(s.islandCounts, cargo, s.pointCard);
    const canAffordNow = me.money >= topBid;
    const loansNeeded = canAffordNow ? 0 : Math.ceil((topBid - me.money) / 10);
    const canAffordWithLoans = loansNeeded <= s.maxAdditionalLoans;

    let declineScore = -Infinity;
    if (canAffordWithLoans) {
        const cashAfter = me.money + loansNeeded * 10 - topBid;
        const interestCost = params.loanInterestPerRound * Math.min(ir.supply.estimatedRoundsLeft, 7);
        const loanCost = loansNeeded * (params.loanPrincipalPenalty + interestCost);
        const lowCashPen =
            end < 0.85 && cashAfter < params.workingCashFloor
                ? (params.workingCashFloor - cashAfter) * params.lowCashPenalty * (1 - end)
                : 0;
        const upkeepRiskPen =
            s.interestPerTurn + loansNeeded > cashAfter ? (s.interestPerTurn + loansNeeded - cashAfter) * 6.0 : 0;
        declineScore = ownCargoVal * params.islandScoreWeight - topBid * cashW - loanCost - lowCashPen - upkeepRiskPen;
    }

    // Note: if topBid === 0, Accept gives $0 and hands cargo away for free, while Decline costs $0!
    // Only Accept $0 if our own marginal value is strictly negative (plurality collapse trap!).
    return {
        preferDecline: declineScore > bestAcceptScore,
        acceptScore: bestAcceptScore,
        declineScore,
        bestAcceptBidder,
        needsLoanForDecline: !canAffordNow && canAffordWithLoans,
    };
}

/**
 * Compute optimal sealed bid (or additional tie-break bid) for `Phase.Bid`.
 * Returns `{ targetTotalBid, needsLoan }` where `targetTotalBid` is total bid (`bid + additionalBid`).
 */
export function computeOptimalBid(
    G: GameState,
    playerId: number,
    ir: GameContextIR,
    params: BotParams
): { targetTotalBid: number; needsLoan: boolean } {
    const me = G.players[playerId];
    const s = ir.self;
    const isTieBreak = G.highestBidders.length > 0;
    const alreadyBid = isTieBreak ? me.bid : 0;

    if (G.auctioningPlayer === undefined || G.auctioningPlayer < 0) {
        return { targetTotalBid: alreadyBid, needsLoan: false };
    }

    const cargo = G.players[G.auctioningPlayer].ship.containers.map((c) => c.color);
    const immediateVal = marginalIslandValue(s.islandCounts, cargo, s.pointCard);
    const end = ir.supply.endgameProximity;

    // Early/mid-game forward-looking valuation: on a small/mid island, a multi-container bundle
    // containing high-value colors may temporarily trigger plurality cancellation even though we
    // will later accumulate low-value pieces to absorb the cancellation.
    // Keep single-piece negative traps strictly at $0!
    let effectiveVal = immediateVal;
    if (cargo.length >= 2 && end < 0.78) {
        const trashBuffer = Math.max(1, Math.round(2.5 * (1 - end)));
        const bufferedCounts = { ...s.islandCounts, [s.trashColor]: s.islandCounts[s.trashColor] + trashBuffer };
        const futureVal = marginalIslandValue(bufferedCounts, cargo, s.pointCard);
        if (futureVal > immediateVal) {
            // Weight future-stabilized value more strongly early, decaying to 0 by late/endgame.
            const futureWeight = Math.max(0, Math.min(0.65, (0.78 - end) * 0.85));
            effectiveVal = immediateVal * (1 - futureWeight) + futureVal * futureWeight;
        }
    }

    // Never pay positive money for cargo with <= 0 effective value (plurality cancellation trap!).
    if (effectiveVal <= 0) {
        return { targetTotalBid: alreadyBid, needsLoan: false };
    }

    // Determine our target bid: remember accepting hands the auctioneer 2x our bid!
    const targetFrac = params.bidValueFractionEarly * (1 - end) + params.bidValueFractionLate * end;
    let idealBid = effectiveVal * targetFrac;

    // Look at expected competition from other bidders (excluding self).
    // Note: opponents' true point cards are hidden, so their *mean* estimated bid understates
    // the upper-tail risk that at least one opponent holds a card valuing this cargo highly!
    let strongestOtherBid = 0;
    let auctioneerVal = effectiveVal;
    if (ir.activeAuction) {
        auctioneerVal = ir.activeAuction.auctioneerMarginalValue;
        for (const b of ir.activeAuction.bidders) {
            if (b.playerId === playerId) continue;
            // Account for hidden-card upside among rivals (+25% upper-tail cushion, capped by liquidity).
            const rivalUpper = Math.min(b.maxLiquidity, Math.ceil(b.estimatedBid * 1.25));
            if (rivalUpper > strongestOtherBid) strongestOtherBid = rivalUpper;
        }
    }

    // Guard against over-shading on high-value bundles: never shade below 72% of our own idealBid
    // when rivals have cash, otherwise a rival holding a matching hidden card steals the bundle cheaply!
    const rivalsHaveCash = ir.players.some(
        (p) => p.id !== playerId && p.id !== G.auctioningPlayer && !p.isDropped && p.maxLiquidity >= 3
    );
    if (strongestOtherBid > 0 && rivalsHaveCash) {
        const beatRival = strongestOtherBid + 1;
        const antiDeclineFloor = Math.ceil(auctioneerVal / 3.0);
        const shadeFloor = idealBid * 0.72;
        if (beatRival <= effectiveVal * params.bidHardCapFraction) {
            const target = Math.max(shadeFloor, Math.min(idealBid, Math.max(beatRival, antiDeclineFloor)));
            idealBid = Math.min(
                effectiveVal * params.bidHardCapFraction,
                Math.max(target, Math.min(beatRival, idealBid * 1.1))
            );
        } else {
            idealBid = Math.min(idealBid, effectiveVal * (params.bidHardCapFraction - 0.06));
        }
    } else {
        // No rival liquidity: bid just enough to deter auctioneer decline, never more than idealBid.
        const antiDecline = Math.max(1, Math.ceil(auctioneerVal / 3.0));
        idealBid = Math.min(idealBid, Math.max(1, antiDecline));
    }

    // In a tie-break round, opponents already bid `alreadyBid`; add a sharp increment if still profitable.
    if (isTieBreak) {
        const hardCap = Math.floor(effectiveVal * params.bidHardCapFraction);
        if (alreadyBid >= hardCap) {
            return { targetTotalBid: alreadyBid, needsLoan: false };
        }
        const bump = Math.max(1, Math.min(3, Math.round((hardCap - alreadyBid) * 0.45)));
        idealBid = Math.min(hardCap, Math.max(idealBid, alreadyBid + bump));
    }

    // Enforce working-cash discipline early/mid (don't leave ourselves unable to pay upkeep interest!).
    const interestBuffer = s.interestPerTurn;
    const minCashReserve = end > 0.75 ? interestBuffer : Math.max(interestBuffer, 2);
    const hardCapDollars = Math.max(0, Math.floor(effectiveVal * params.bidHardCapFraction));

    let targetTotal = Math.max(alreadyBid, Math.min(hardCapDollars, Math.round(idealBid)));

    // Check if taking a loan is warranted for a huge bargain/value bundle.
    const affordableWithoutLoan = Math.max(alreadyBid, me.money - minCashReserve);
    if (targetTotal <= me.money) {
        if (targetTotal > affordableWithoutLoan && effectiveVal - targetTotal < 5) {
            targetTotal = Math.min(targetTotal, affordableWithoutLoan);
        }
        return { targetTotalBid: targetTotal, needsLoan: false };
    }

    // Would require a loan: borrow if net surplus clearly beats loan cost (~$12-$14 in classic, $11 in offshore).
    const loanThreshold = 12.5 + Math.min(ir.supply.estimatedRoundsLeft, 5) * 0.5;
    const canBorrow = s.maxAdditionalLoans > 0 && me.money + 10 >= targetTotal;
    if (canBorrow && effectiveVal - targetTotal >= loanThreshold) {
        return { targetTotalBid: targetTotal, needsLoan: true };
    }

    // Otherwise cap to current cash (keeping upkeep interest buffer if possible).
    return {
        targetTotalBid: Math.max(
            alreadyBid,
            Math.min(me.money, Math.max(affordableWithoutLoan, Math.min(me.money, targetTotal)))
        ),
        needsLoan: false,
    };
}

/**
 * Helper: list of colors sorted by marginal value to `self`.
 */
export function colorsBySelfMarginalValue(ir: GameContextIR): ContainerColor[] {
    return containerColors.slice().sort((a, b) => ir.self.marginalColorValue[b] - ir.self.marginalColorValue[a]);
}
