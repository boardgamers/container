import pointCards from '../cards';
import {
    ContainerColor,
    containerColors,
    ContainerPiece,
    GameState,
    Phase,
    Player,
    PointCard,
    ShipPosition,
} from '../gamestate';
import { GameEventName, LogMove } from '../log';
import { MoveName } from '../move';
import { reserved } from '../offshore';

export type GamePhaseStage = 'early' | 'mid' | 'late' | 'endgame';

export type ColorCounts = Record<ContainerColor, number>;

export interface ColorPipeline {
    color: ContainerColor;
    inSupply: number;
    inFactories: number;
    inWarehouses: number;
    onShips: number;
    onIslands: number;
    inBankLots: number;
    inBankHoldings: number;
    minFactoryPrice: number | null;
    maxFactoryPrice: number | null;
    minWarehousePrice: number | null;
    maxWarehousePrice: number | null;
    /** Number of factories of this color currently owned across all players. */
    factoriesOwned: number;
    /** Number of factories of this color still available in supply. */
    factoriesLeft: number;
}

export interface PlayerPublicIR {
    id: number;
    isDropped: boolean;
    /** Strictly public cash estimate (exact own cash for viewerId). */
    publicCash: number;
    loans: number;
    maxAdditionalLoans: number;
    /** Maximum cash spendable including taking remaining loans. */
    maxLiquidity: number;
    /** Classic interest per turn (0 in Offshore Island). */
    interestPerTurn: number;
    factories: ContainerColor[];
    factoryStoreCount: number;
    factoryStoreCapacity: number;
    warehouses: number;
    warehouseStoreCount: number;
    warehouseStoreCapacity: number;
    shipPosition: ShipPosition;
    shipCargo: ContainerColor[];
    islandCounts: ColorCounts;
    islandTotal: number;
    bankHolding: ContainerColor[];
    /** Probability distribution over `pointCards` (index 0..4). Exact one-hot for self. */
    cardBeliefs: number[];
    /** Expected island score under `cardBeliefs` (exact for self). */
    expectedIslandScore: number;
    /** Rough current net-worth proxy (cash + expected island + liquidation - loans). */
    estimatedScore: number;
}

export interface AuctionEstimate {
    auctioneerId: number;
    cargo: ContainerColor[];
    /** Per-bidder estimated marginal island value and likely bid. */
    bidders: Array<{
        playerId: number;
        expectedMarginalValue: number;
        maxLiquidity: number;
        estimatedBid: number;
    }>;
    expectedHighestBid: number;
    expectedSecondBid: number;
    bestBidderId: number | null;
    /** Bank doubles accepted bids: 2 * expectedHighestBid. */
    expectedAcceptPayout: number;
    /** Auctioneer's own marginal value (exact if viewer is auctioneer, expected otherwise). */
    auctioneerMarginalValue: number;
    /** Net advantage of declining vs accepting for auctioneer: (ownValue - highestBid) - (2 * highestBid). */
    auctioneerDeclineNetAdvantage: number;
}

export interface SelfOverviewIR {
    id: number;
    money: number;
    loans: number;
    maxAdditionalLoans: number;
    maxLiquidity: number;
    interestPerTurn: number;
    actions: number;
    didDomesticSale: boolean;
    pointCardIndex: number;
    pointCard: PointCard;
    /** Base values per color on our point card. */
    cardBaseValues: Record<ContainerColor, number>;
    /** Color with baseValue=5, specialValue=10. */
    bonusColor: ContainerColor;
    /** Color with baseValue=10. */
    topColor: ContainerColor;
    /** Color with baseValue=2. */
    trashColor: ContainerColor;
    islandCounts: ColorCounts;
    islandScore: number;
    /** Currently cancelled color on our island (null if island empty). */
    cancelledColor: ContainerColor | null;
    /** Whether we already have all 5 colors on our island. */
    hasAllFiveColors: boolean;
    /** Colors with 0 containers on our island. */
    missingColors: ContainerColor[];
    /** Exact marginal score gain of adding 1 container of each color to our island right now. */
    marginalColorValue: Record<ContainerColor, number>;
    /** Free factory store slots (respecting Offshore bank reserves). */
    freeFactorySlots: number;
    /** Free warehouse store slots (respecting Offshore bank reserves). */
    freeWarehouseSlots: number;
    /** Free ship slots (capacity 5). */
    freeShipSlots: number;
    /** Auction estimate if our ship currently carries cargo. */
    shipAuctionEstimate: AuctionEstimate | null;
    /** Factory colors we can still build (not already owned and left in supply). */
    buildableFactoryColors: ContainerColor[];
    nextFactoryCost: number | null;
    nextWarehouseCost: number | null;
}

export interface OffshoreOverviewIR {
    cashLots: number[];
    containerLots: ContainerColor[][];
    activeAuctions: Array<{
        type: 'cash' | 'containers';
        lot: number;
        bidder: number;
        cash: number;
        containerCount: number;
    }>;
    calledThisTurn: boolean;
    wonThisTurn: boolean;
    pendingDecisionKind: 'return' | 'distribute' | 'seize' | null;
}

export interface GameContextIR {
    viewerId: number;
    numPlayers: number;
    round: number;
    phase: Phase;
    stage: GamePhaseStage;
    isOffshore: boolean;
    /** Supply clock: game ends at turn end when >= 2 colors have 0 left in supply. */
    supply: {
        counts: ColorCounts;
        totalLeft: number;
        initialPerColor: number;
        colorsEmpty: number;
        /** Two smallest remaining supply counts (e.g. [0, 2] means 2 containers of one color away from end). */
        scarcestTwo: [number, number];
        /** 0.0 (start) -> 1.0 (endgame imminent / triggered). */
        endgameProximity: number;
        /** Rough remaining full rounds across the table. */
        estimatedRoundsLeft: number;
    };
    pipeline: Record<ContainerColor, ColorPipeline>;
    tableCash: {
        totalPublicCash: number;
        averageCash: number;
        totalLoans: number;
        /** Ratio of average cash to starting $20; < 0.7 indicates tight liquidity. */
        liquidityIndex: number;
    };
    self: SelfOverviewIR;
    players: PlayerPublicIR[];
    /** If currently in Bid or AcceptDecline, auction details for the active ship. */
    activeAuction: AuctionEstimate | null;
    offshore: OffshoreOverviewIR | null;
}

export function emptyColorCounts(): ColorCounts {
    return {
        [ContainerColor.Orange]: 0,
        [ContainerColor.Brown]: 0,
        [ContainerColor.White]: 0,
        [ContainerColor.Black]: 0,
        [ContainerColor.Tan]: 0,
    };
}

export function countColors(colors: ReadonlyArray<ContainerColor>): ColorCounts {
    const counts = emptyColorCounts();
    for (let i = 0; i < colors.length; i++) {
        counts[colors[i]]++;
    }
    return counts;
}

export function countPieces(pieces: ReadonlyArray<ContainerPiece>): ColorCounts {
    const counts = emptyColorCounts();
    for (let i = 0; i < pieces.length; i++) {
        counts[pieces[i].color]++;
    }
    return counts;
}

/**
 * Find the index (0..4) of a PointCard inside the canonical `pointCards` array.
 * Returns -1 if not found.
 */
export function pointCardIndexOf(card: PointCard | null): number {
    if (!card) return -1;
    const top = card.containerValues[0]?.containerColor;
    for (let i = 0; i < pointCards.length; i++) {
        if (pointCards[i].containerValues[0].containerColor === top) return i;
    }
    return -1;
}

/**
 * Exact Container island scoring function mirroring `engine.ts:calculateEndScore`.
 *
 * Rules:
 * - If all 5 colors are present (>= 1 each), use `specialValue` (the 5-pt color becomes 10-pt).
 * - Otherwise use `baseValue`.
 * - Find the most-frequent color present; ties are broken by:
 *   1) `pointCard.containerValues[1].containerColor` (the 5/10* color) loses ties first,
 *   2) otherwise the color with the lower `baseValue` loses ties first.
 * - Subtract all containers of that most-frequent color (effectively cancelling it to $0).
 */
export function scoreIsland(
    counts: ColorCounts,
    pointCard: PointCard
): { score: number; cancelledColor: ContainerColor | null; hasAllFive: boolean } {
    let total = 0;
    let distinct = 0;
    for (let i = 0; i < containerColors.length; i++) {
        const c = counts[containerColors[i]];
        if (c > 0) {
            total += c;
            distinct++;
        }
    }
    if (total === 0) {
        return { score: 0, cancelledColor: null, hasAllFive: false };
    }

    const hasAllFive = distinct === 5;
    const specialTieColor = pointCard.containerValues[1].containerColor;

    // Match engine.ts reduce tie-break order across present colors.
    let mostColor: ContainerColor | null = null;
    let mostCount = -1;
    let mostBaseValue = 999;

    for (let i = 0; i < pointCard.containerValues.length; i++) {
        const cv = pointCard.containerValues[i];
        const count = counts[cv.containerColor];
        if (count <= 0) continue;

        if (mostColor === null) {
            mostColor = cv.containerColor;
            mostCount = count;
            mostBaseValue = cv.baseValue;
            continue;
        }

        if (count > mostCount) {
            mostColor = cv.containerColor;
            mostCount = count;
            mostBaseValue = cv.baseValue;
        } else if (count === mostCount) {
            // Engine rule: specialTieColor (containerValues[1]) is cancelled first;
            // otherwise the lower baseValue color is cancelled first.
            if (cv.containerColor === specialTieColor) {
                mostColor = cv.containerColor;
                mostBaseValue = cv.baseValue;
            } else if (mostColor !== specialTieColor && cv.baseValue < mostBaseValue) {
                mostColor = cv.containerColor;
                mostBaseValue = cv.baseValue;
            }
        }
    }

    let score = 0;
    for (let i = 0; i < pointCard.containerValues.length; i++) {
        const cv = pointCard.containerValues[i];
        const count = counts[cv.containerColor];
        if (count <= 0 || cv.containerColor === mostColor) continue;
        score += count * (hasAllFive ? cv.specialValue : cv.baseValue);
    }

    return { score, cancelledColor: mostColor, hasAllFive };
}

/**
 * Exact marginal island score change of adding `added` colors to `baseCounts`.
 */
export function marginalIslandValue(
    baseCounts: ColorCounts,
    added: ReadonlyArray<ContainerColor>,
    pointCard: PointCard
): number {
    if (added.length === 0) return 0;
    const before = scoreIsland(baseCounts, pointCard).score;
    const next: ColorCounts = { ...baseCounts };
    for (let i = 0; i < added.length; i++) {
        next[added[i]]++;
    }
    const after = scoreIsland(next, pointCard).score;
    return after - before;
}

/**
 * Reconstruct each player's public cash strictly from `G.log` and public game state.
 * Never reads `G.players[p].money` for `p !== viewerId`.
 */
export function reconstructPublicCash(G: GameState, viewerId: number): number[] {
    const n = G.players.length;
    const cash = new Array<number>(n).fill(20);
    const factories = new Array<number>(n).fill(1);
    const warehouses = new Array<number>(n).fill(1);
    const loans = new Array<number>(n).fill(0);
    const lastNonLoanMove: Array<MoveName | null> = new Array(n).fill(null);

    // Offshore bank public escrow tracking
    const isOffshore = Boolean(G.offshoreBank);
    const cashLots = isOffshore ? [1, 2, 3] : [0, 0, 0];
    let activeContainerBid: { bidder: number; cash: number; lot: number } | null = null;
    let activeCashLotFrozen: number | null = null;

    const addBankCash = (amount: number) => {
        if (!isOffshore || amount <= 0) return;
        const unfrozen = [0, 1, 2].filter((i) => i !== activeCashLotFrozen);
        if (unfrozen.length === 0) return;
        for (let i = 0; i < amount; i++) {
            cashLots[unfrozen[i % unfrozen.length]]++;
        }
    };

    const payUpkeep = (p: number) => {
        if (isOffshore) return;
        for (let i = 0; i < loans[p]; i++) {
            if (cash[p] > 0) cash[p]--;
        }
    };

    // Track whether the previous log move ended a turn so we know when the next mover paid upkeep.
    let pendingUpkeep = false;

    for (let i = 0; i < G.log.length; i++) {
        const entry = G.log[i];
        if (entry.type === 'event') {
            if (entry.event.name === GameEventName.Upkeep) {
                const text = entry.event.interest || '';
                // Bank auction win: "<name> wins bank cash lot <1|2|3>" or "... containers lot ..."
                const winMatch = text.match(/wins bank (cash|containers) lot (\d+)/);
                if (winMatch) {
                    const kind = winMatch[1];
                    const lotIdx = parseInt(winMatch[2], 10) - 1;
                    if (kind === 'cash' && lotIdx >= 0 && lotIdx < 3) {
                        const winner = G.players.find((pl) => pl.name && text.startsWith(pl.name));
                        if (winner) {
                            cash[winner.id] += cashLots[lotIdx];
                        }
                        cashLots[lotIdx] = 0;
                        activeCashLotFrozen = null;
                    } else if (kind === 'containers') {
                        if (activeContainerBid) {
                            addBankCash(activeContainerBid.cash);
                            activeContainerBid = null;
                        }
                    }
                } else if (text.includes('seizes a warehouse')) {
                    const victim = G.players.find((pl) => pl.name && text.includes(pl.name));
                    if (victim) {
                        warehouses[victim.id] = Math.max(1, warehouses[victim.id] - 1);
                        loans[victim.id] = Math.max(0, loans[victim.id] - 1);
                    }
                } else if (text.includes('seizes a factory')) {
                    const victim = G.players.find((pl) => pl.name && text.includes(pl.name));
                    if (victim) {
                        factories[victim.id] = Math.max(1, factories[victim.id] - 1);
                        loans[victim.id] = Math.max(0, loans[victim.id] - 1);
                    }
                } else {
                    const intMatch = text.match(/pays \$(\d+) interest to the Off-Shore Bank/);
                    if (intMatch) {
                        const paid = parseInt(intMatch[1], 10);
                        const payer = G.players.find((pl) => pl.name && text.startsWith(pl.name));
                        if (payer) cash[payer.id] -= paid;
                        addBankCash(paid);
                    }
                }
            }
            continue;
        }

        if (entry.type !== 'move') continue;
        const m = entry as LogMove;
        const p = m.player;

        if (
            pendingUpkeep &&
            m.move.name !== MoveName.Bid &&
            m.move.name !== MoveName.Accept &&
            m.move.name !== MoveName.Decline
        ) {
            payUpkeep(p);
            pendingUpkeep = false;
        }

        switch (m.move.name) {
            case MoveName.BuyFactory: {
                factories[p]++;
                const cost = factories[p] * 3;
                cash[p] -= cost;
                break;
            }
            case MoveName.BuyWarehouse: {
                warehouses[p]++;
                const cost = warehouses[p] + 2;
                cash[p] -= cost;
                break;
            }
            case MoveName.BuyFromFactory: {
                const match = m.simple?.match(/for \$(\d+)/);
                const price = match ? parseInt(match[1], 10) : 2;
                const seller = m.move.data.player;
                cash[p] -= price;
                cash[seller] += price;
                break;
            }
            case MoveName.BuyFromWarehouse: {
                const match = m.simple?.match(/for \$(\d+)/);
                const price = match ? parseInt(match[1], 10) : 3;
                const seller = m.move.data.player;
                cash[p] -= price;
                cash[seller] += price;
                break;
            }
            case MoveName.Produce: {
                if (lastNonLoanMove[p] !== MoveName.Produce) {
                    const before = p === 0 ? n - 1 : p - 1;
                    cash[p] -= 1;
                    cash[before] += 1;
                }
                break;
            }
            case MoveName.DomesticSale: {
                cash[p] += 2;
                break;
            }
            case MoveName.GetLoan: {
                loans[p]++;
                cash[p] += 10;
                break;
            }
            case MoveName.PayLoan: {
                loans[p] = Math.max(0, loans[p] - 1);
                cash[p] -= 10;
                break;
            }
            case MoveName.Accept: {
                const match = m.simple?.match(/bid of \$(\d+)/);
                const bid = match ? parseInt(match[1], 10) : 0;
                const winner = m.move.data;
                cash[winner] -= bid;
                cash[p] += bid * 2;
                pendingUpkeep = true;
                break;
            }
            case MoveName.Decline: {
                const match = m.simple?.match(/for \$(\d+)/);
                const bid = match ? parseInt(match[1], 10) : 0;
                cash[p] -= bid;
                addBankCash(bid);
                pendingUpkeep = true;
                break;
            }
            case MoveName.Pass: {
                pendingUpkeep = true;
                break;
            }
            case MoveName.CallBank: {
                if (m.move.data.type === 'containers') {
                    const newBidCash = m.move.extraData.cash || 0;
                    if (activeContainerBid) {
                        cash[activeContainerBid.bidder] += activeContainerBid.cash;
                    }
                    cash[p] -= newBidCash;
                    activeContainerBid = { bidder: p, cash: newBidCash, lot: m.move.data.lot };
                } else {
                    activeCashLotFrozen = m.move.data.lot;
                }
                break;
            }
            default:
                break;
        }

        if (m.move.name !== MoveName.GetLoan && m.move.name !== MoveName.PayLoan) {
            lastNonLoanMove[p] = m.move.name;
        }
    }

    // If the last logged move ended a turn, the current player already paid upkeep for this turn.
    if (pendingUpkeep && G.phase === Phase.Move && G.currentPlayers.length === 1) {
        payUpkeep(G.currentPlayers[0]);
    }

    // Reconcile any unlogged loans (e.g. synthetic test states with empty logs or mid-bid hidden loans)
    // using only publicly visible `loans.length` vs logged loans.
    for (let p = 0; p < n; p++) {
        if (p === viewerId) {
            cash[p] = G.players[p].money;
        } else {
            const loanDelta = G.players[p].loans.length - loans[p];
            if (loanDelta !== 0) {
                cash[p] += loanDelta * 10;
            }
            // If cash drifted negative due to a synthetic/truncated log, clamp at 0.
            if (cash[p] < 0) cash[p] = 0;
        }
    }

    return cash;
}

/**
 * Infer a probability distribution over the 5 fixed PointCards for each player
 * strictly from public observations (viewer's own card, public island holdings,
 * revealed auction bids in `G.log`, and public factory/warehouse purchases).
 */
export function inferOpponentCardBeliefs(G: GameState, viewerId: number): number[][] {
    const n = G.players.length;
    const numCards = pointCards.length; // 5
    const ownCardIdx = pointCardIndexOf(G.players[viewerId].pointCard);

    // Log-likelihood matrix: logW[player][cardIdx]
    const logW: number[][] = [];
    for (let p = 0; p < n; p++) {
        if (p === viewerId && ownCardIdx >= 0) {
            const row = new Array<number>(numCards).fill(-1e9);
            row[ownCardIdx] = 0;
            logW.push(row);
        } else {
            const row = new Array<number>(numCards).fill(0);
            if (ownCardIdx >= 0) row[ownCardIdx] = -1e9;
            logW.push(row);
        }
    }

    // 1. Island holdings evidence: players strongly prefer cards that score their acquired island well.
    for (let p = 0; p < n; p++) {
        if (p === viewerId) continue;
        const island = G.players[p].containersOnIsland;
        if (island.length === 0) continue;
        const counts = countPieces(island);
        const scores = pointCards.map((card) => scoreIsland(counts, card).score);
        const meanScore = scores.reduce((a, b) => a + b, 0) / numCards;
        for (let c = 0; c < numCards; c++) {
            if (c === ownCardIdx) continue;
            // Scale smoothly so even 2-4 island pieces tilt beliefs without overconfident collapse.
            logW[p][c] += (scores[c] - meanScore) * 0.14;
        }
    }

    // 2. Revealed auction bids in visible `G.log`:
    // Track ship cargo per player as we walk the log to see what bundles people bid strongly on.
    const shipCargo: ContainerColor[][] = Array.from({ length: n }, () => []);
    const islandHistory: ColorCounts[] = Array.from({ length: n }, () => emptyColorCounts());
    let currentAuctioneer = -1;
    let pendingBids: Array<{ player: number; price: number }> = [];

    for (let i = 0; i < G.log.length; i++) {
        const entry = G.log[i];
        if (entry.type !== 'move') continue;
        const m = entry as LogMove;
        const p = m.player;

        switch (m.move.name) {
            case MoveName.BuyFromWarehouse:
                shipCargo[p].push(m.move.data.piece.color);
                break;
            case MoveName.LoadBankContainer:
                shipCargo[p].push(m.move.data.color);
                break;
            case MoveName.Sail:
                if (m.move.data === ShipPosition.Island) {
                    currentAuctioneer = p;
                    pendingBids = [];
                }
                break;
            case MoveName.Bid: {
                const existing = pendingBids.find((b) => b.player === p);
                const price = m.move.extraData?.price ?? 0;
                if (existing) existing.price += price;
                else pendingBids.push({ player: p, price });
                break;
            }
            case MoveName.Accept:
            case MoveName.Decline: {
                const cargo = currentAuctioneer >= 0 ? shipCargo[currentAuctioneer] : [];
                if (cargo.length > 0) {
                    // Use revealed bids to update beliefs on each non-viewer bidder.
                    for (const b of pendingBids) {
                        if (b.player === viewerId || b.price <= 0) continue;
                        const vals = pointCards.map((card) =>
                            marginalIslandValue(islandHistory[b.player], cargo, card)
                        );
                        const meanVal = vals.reduce((a, v) => a + v, 0) / numCards;
                        const bidWeight = Math.min(1.0, b.price / (cargo.length * 4));
                        for (let c = 0; c < numCards; c++) {
                            if (c === ownCardIdx) continue;
                            logW[b.player][c] += (vals[c] - meanVal) * 0.08 * bidWeight;
                        }
                    }

                    // If auctioneer declined (bought their own cargo), that's also strong evidence.
                    if (m.move.name === MoveName.Decline && p !== viewerId) {
                        const vals = pointCards.map((card) => marginalIslandValue(islandHistory[p], cargo, card));
                        const meanVal = vals.reduce((a, v) => a + v, 0) / numCards;
                        for (let c = 0; c < numCards; c++) {
                            if (c === ownCardIdx) continue;
                            logW[p][c] += (vals[c] - meanVal) * 0.1;
                        }
                    }

                    // Update tracked island history.
                    const receiver = m.move.name === MoveName.Accept ? m.move.data : p;
                    for (let k = 0; k < cargo.length; k++) {
                        islandHistory[receiver][cargo[k]]++;
                    }
                    shipCargo[currentAuctioneer] = [];
                }
                currentAuctioneer = -1;
                pendingBids = [];
                break;
            }
            default:
                break;
        }
    }

    // Convert log-weights to normalized probabilities with temperature clamping to avoid NaN/underflow.
    const probs: number[][] = [];
    for (let p = 0; p < n; p++) {
        if (p === viewerId && ownCardIdx >= 0) {
            const row = new Array<number>(numCards).fill(0);
            row[ownCardIdx] = 1;
            probs.push(row);
            continue;
        }
        let maxLog = -Infinity;
        for (let c = 0; c < numCards; c++) {
            if (c !== ownCardIdx && logW[p][c] > maxLog) maxLog = logW[p][c];
        }
        const row = new Array<number>(numCards).fill(0);
        let sum = 0;
        for (let c = 0; c < numCards; c++) {
            if (c === ownCardIdx) continue;
            const v = Math.exp(Math.max(-12, Math.min(12, logW[p][c] - maxLog)));
            row[c] = v;
            sum += v;
        }
        for (let c = 0; c < numCards; c++) {
            row[c] = sum > 0 ? row[c] / sum : c === ownCardIdx ? 0 : 1 / (numCards - (ownCardIdx >= 0 ? 1 : 0));
        }
        probs.push(row);
    }

    // Light exclusivity coupling (cards are dealt without replacement):
    // 2 rounds of soft column-cap normalization when >= 2 opponents exist.
    if (n >= 3) {
        for (let iter = 0; iter < 2; iter++) {
            for (let c = 0; c < numCards; c++) {
                if (c === ownCardIdx) continue;
                let colSum = 0;
                for (let p = 0; p < n; p++) {
                    if (p !== viewerId) colSum += probs[p][c];
                }
                if (colSum > 1) {
                    const scale = 1 / colSum;
                    for (let p = 0; p < n; p++) {
                        if (p !== viewerId) probs[p][c] *= scale;
                    }
                }
            }
            for (let p = 0; p < n; p++) {
                if (p === viewerId) continue;
                let rowSum = 0;
                for (let c = 0; c < numCards; c++) rowSum += probs[p][c];
                if (rowSum > 0) {
                    for (let c = 0; c < numCards; c++) probs[p][c] /= rowSum;
                }
            }
        }
    }

    return probs;
}

/**
 * Expected marginal island value of adding `cargo` to a player given their `cardBeliefs`.
 */
export function expectedMarginalValueForPlayer(
    islandCounts: ColorCounts,
    cargo: ReadonlyArray<ContainerColor>,
    cardBeliefs: ReadonlyArray<number>
): number {
    if (cargo.length === 0) return 0;
    let ev = 0;
    for (let c = 0; c < pointCards.length; c++) {
        const w = cardBeliefs[c];
        if (w <= 0) continue;
        ev += w * marginalIslandValue(islandCounts, cargo, pointCards[c]);
    }
    return ev;
}

/**
 * Estimate the outcome of an Island auction for `cargo` brought by `auctioneerId`,
 * strictly using public information (`players` IR).
 */
export function estimateAuctionOutcome(
    players: ReadonlyArray<PlayerPublicIR>,
    auctioneerId: number,
    cargo: ReadonlyArray<ContainerColor>,
    endgameProximity: number
): AuctionEstimate {
    const auctioneer = players[auctioneerId];
    const auctioneerMarginalValue = expectedMarginalValueForPlayer(
        auctioneer.islandCounts,
        cargo,
        auctioneer.cardBeliefs
    );

    // Bidders typically pay a fraction of marginal island value (higher near endgame as cash hoarding matters less),
    // and can dip into loans when a cargo bundle is huge.
    const baseBidRatio = 0.52 + 0.24 * endgameProximity;

    const bidders: AuctionEstimate['bidders'] = [];
    for (let i = 0; i < players.length; i++) {
        const pl = players[i];
        if (pl.id === auctioneerId || pl.isDropped) continue;
        const val = expectedMarginalValueForPlayer(pl.islandCounts, cargo, pl.cardBeliefs);
        // Reserve a small working cash buffer early/mid, less in endgame.
        const reserve = Math.round(3 * (1 - endgameProximity));
        const softCap = Math.max(0, pl.publicCash - reserve);
        // Players will take a loan if marginal value clearly justifies the $11+ loan cost.
        const loanWillingness =
            val >= 14 ? pl.maxAdditionalLoans * 10 : val >= 9 ? Math.min(1, pl.maxAdditionalLoans) * 8 : 0;
        const effectiveCap = Math.min(pl.maxLiquidity, softCap + loanWillingness);
        const rawTarget = Math.max(0, val * baseBidRatio);
        const estimatedBid = Math.max(0, Math.min(effectiveCap, Math.round(rawTarget)));

        bidders.push({
            playerId: pl.id,
            expectedMarginalValue: val,
            maxLiquidity: pl.maxLiquidity,
            estimatedBid,
        });
    }

    bidders.sort((a, b) => b.estimatedBid - a.estimatedBid || b.expectedMarginalValue - a.expectedMarginalValue);

    const expectedHighestBid = bidders.length > 0 ? bidders[0].estimatedBid : 0;
    const expectedSecondBid = bidders.length > 1 ? bidders[1].estimatedBid : 0;
    const bestBidderId = bidders.length > 0 ? bidders[0].playerId : null;
    const expectedAcceptPayout = expectedHighestBid * 2;
    // Accepting yields +2B (and opponent gains cargo); declining costs -B and yields +ownValue.
    // Net swing for auctioneer alone: (ownValue - B) - (2B) = ownValue - 3B.
    const auctioneerDeclineNetAdvantage = auctioneerMarginalValue - 3 * expectedHighestBid;

    return {
        auctioneerId,
        cargo: cargo.slice(),
        bidders,
        expectedHighestBid,
        expectedSecondBid,
        bestBidderId,
        expectedAcceptPayout,
        auctioneerMarginalValue,
        auctioneerDeclineNetAdvantage,
    };
}

/**
 * Build the complete Intermediate Representation (`GameContextIR`) from `G`
 * strictly from `viewerId`'s public + own-private viewpoint.
 */
export interface IRProbeHint {
    /** When true, `G` is already a secret-sanitized probe whose `pl.money` holds public cash. */
    useSanitizedProbeMoney: boolean;
    /** Pre-scoring public cash snapshot to use when a probe move transitions to `Phase.GameEnd`. */
    preEndPublicCash?: number[];
    /** Cached card beliefs from the root state (beliefs don't change mid-turn during Phase.Move). */
    cachedBeliefs: number[][];
    /** Frozen root supply-clock weights so producing 1 piece doesn't cause an artificial infra-valuation cliff. */
    frozenClock?: {
        endgameProximity: number;
        estimatedRoundsLeft: number;
    };
}

export function buildGameContextIR(G: GameState, viewerId: number, hint?: IRProbeHint): GameContextIR {
    const n = G.players.length;
    const isOffshore = Boolean(G.offshoreBank);
    const initialPerColor = n * 4;

    // 1. Supply counts & game clock
    const supplyCounts = countPieces(G.containersLeft);
    let totalLeft = 0;
    let colorsEmpty = 0;
    const sortedSupply: number[] = [];
    for (let i = 0; i < containerColors.length; i++) {
        const c = supplyCounts[containerColors[i]];
        totalLeft += c;
        if (c === 0) colorsEmpty++;
        sortedSupply.push(c);
    }
    sortedSupply.sort((a, b) => a - b);
    const scarcestTwo: [number, number] = [sortedSupply[0], sortedSupply[1]];
    // Second-scarcest color determines how many containers remain before 2 colors empty.
    const secondScarcest = scarcestTwo[1];
    const rawEndgameProximity =
        colorsEmpty >= 2 ? 1.0 : Math.max(0, Math.min(1, 1 - secondScarcest / Math.max(1, initialPerColor * 0.75)));
    const endgameProximity =
        colorsEmpty >= 2 ? 1.0 : hint?.frozenClock ? hint.frozenClock.endgameProximity : rawEndgameProximity;

    let stage: GamePhaseStage;
    if (colorsEmpty >= 2 || secondScarcest <= 2) {
        stage = 'endgame';
    } else if (secondScarcest <= Math.ceil(initialPerColor * 0.35) || G.round >= 10) {
        stage = 'late';
    } else if (G.round >= 5 || secondScarcest <= Math.ceil(initialPerColor * 0.65)) {
        stage = 'mid';
    } else {
        stage = 'early';
    }

    // Rough remaining full rounds across the table (production drains ~1.5-2.5 containers/round of scarce colors).
    const rawEstimatedRoundsLeft = colorsEmpty >= 2 ? 0 : Math.max(1, Math.ceil(secondScarcest * 1.15));
    const estimatedRoundsLeft =
        colorsEmpty >= 2 ? 0 : hint?.frozenClock ? hint.frozenClock.estimatedRoundsLeft : rawEstimatedRoundsLeft;

    // 2. Color pipeline snapshot
    const pipeline = {} as Record<ContainerColor, ColorPipeline>;
    for (let i = 0; i < containerColors.length; i++) {
        const color = containerColors[i];
        pipeline[color] = {
            color,
            inSupply: supplyCounts[color],
            inFactories: 0,
            inWarehouses: 0,
            onShips: 0,
            onIslands: 0,
            inBankLots: 0,
            inBankHoldings: 0,
            minFactoryPrice: null,
            maxFactoryPrice: null,
            minWarehousePrice: null,
            maxWarehousePrice: null,
            factoriesOwned: 0,
            factoriesLeft: 0,
        };
    }

    for (let i = 0; i < G.factoriesLeft.length; i++) {
        pipeline[G.factoriesLeft[i].color].factoriesLeft++;
    }

    for (let p = 0; p < n; p++) {
        const pl = G.players[p];
        for (let i = 0; i < pl.factories.length; i++) {
            pipeline[pl.factories[i].color].factoriesOwned++;
        }
        for (let i = 0; i < pl.containersOnFactoryStore.length; i++) {
            const item = pl.containersOnFactoryStore[i];
            const entry = pipeline[item.piece.color];
            entry.inFactories++;
            if (entry.minFactoryPrice === null || item.price < entry.minFactoryPrice)
                entry.minFactoryPrice = item.price;
            if (entry.maxFactoryPrice === null || item.price > entry.maxFactoryPrice)
                entry.maxFactoryPrice = item.price;
        }
        for (let i = 0; i < pl.containersOnWarehouseStore.length; i++) {
            const item = pl.containersOnWarehouseStore[i];
            const entry = pipeline[item.piece.color];
            entry.inWarehouses++;
            if (entry.minWarehousePrice === null || item.price < entry.minWarehousePrice) {
                entry.minWarehousePrice = item.price;
            }
            if (entry.maxWarehousePrice === null || item.price > entry.maxWarehousePrice) {
                entry.maxWarehousePrice = item.price;
            }
        }
        for (let i = 0; i < pl.ship.containers.length; i++) {
            pipeline[pl.ship.containers[i].color].onShips++;
        }
        for (let i = 0; i < pl.containersOnIsland.length; i++) {
            pipeline[pl.containersOnIsland[i].color].onIslands++;
        }
        if (pl.bankHolding) {
            for (let i = 0; i < pl.bankHolding.length; i++) {
                pipeline[pl.bankHolding[i].color].inBankHoldings++;
            }
        }
    }

    if (G.offshoreBank) {
        for (let lot = 0; lot < G.offshoreBank.containerLots.length; lot++) {
            const pieces = G.offshoreBank.containerLots[lot];
            for (let i = 0; i < pieces.length; i++) {
                pipeline[pieces[i].color].inBankLots++;
            }
        }
    }

    // 3. Public cash & card beliefs
    // Note: when `G.phase === Phase.GameEnd`, `calculateEndScore` has already overwritten `pl.money`
    // with final scores, so use `preEndPublicCash` (if provided) to avoid double-counting island scores!
    const publicCash =
        G.phase === Phase.GameEnd && hint?.preEndPublicCash
            ? hint.preEndPublicCash.slice()
            : hint?.useSanitizedProbeMoney
            ? G.players.map((pl) => pl.money)
            : reconstructPublicCash(G, viewerId);
    const beliefs = hint?.cachedBeliefs ?? inferOpponentCardBeliefs(G, viewerId);

    // 4. Per-player public summaries
    let totalPublicCash = 0;
    let totalLoans = 0;
    const players: PlayerPublicIR[] = [];

    for (let p = 0; p < n; p++) {
        const pl = G.players[p];
        const cash = publicCash[p];
        const loans = pl.loans.length;
        const maxAdditionalLoans = Math.max(0, 2 - loans);
        const maxLiquidity = cash + maxAdditionalLoans * 10;
        const interestPerTurn = loans;
        const islandCounts = countPieces(pl.containersOnIsland);
        const bankHolding = (pl.bankHolding || []).map((c) => c.color);
        const shipCargo = pl.ship.containers.map((c) => c.color);

        let expectedIslandScore = 0;
        for (let c = 0; c < pointCards.length; c++) {
            if (beliefs[p][c] > 0) {
                expectedIslandScore += beliefs[p][c] * scoreIsland(islandCounts, pointCards[c]).score;
            }
        }

        const estimatedScore =
            cash +
            expectedIslandScore +
            pl.containersOnWarehouseStore.length * 2 +
            (shipCargo.length + bankHolding.length) * 3 -
            loans * 11;

        totalPublicCash += cash;
        totalLoans += loans;

        players.push({
            id: pl.id,
            isDropped: pl.isDropped,
            publicCash: cash,
            loans,
            maxAdditionalLoans,
            maxLiquidity,
            interestPerTurn,
            factories: pl.factories.map((f) => f.color),
            factoryStoreCount: pl.containersOnFactoryStore.length,
            factoryStoreCapacity: pl.factories.length * 2 - reserved(G, pl, 'factory'),
            warehouses: pl.warehouses.length,
            warehouseStoreCount: pl.containersOnWarehouseStore.length,
            warehouseStoreCapacity: pl.warehouses.length - reserved(G, pl, 'warehouse'),
            shipPosition: pl.ship.shipPosition,
            shipCargo,
            islandCounts,
            islandTotal: pl.containersOnIsland.length,
            bankHolding,
            cardBeliefs: beliefs[p],
            expectedIslandScore,
            estimatedScore,
        });
    }

    // 5. Self overview (exact own point card & valuations)
    const me: Player = G.players[viewerId];
    const myPublic = players[viewerId];
    const pointCard = me.pointCard || pointCards[0];
    const myCardIdx = pointCardIndexOf(pointCard);
    const cardBaseValues = {} as Record<ContainerColor, number>;
    for (let i = 0; i < pointCard.containerValues.length; i++) {
        const cv = pointCard.containerValues[i];
        cardBaseValues[cv.containerColor] = cv.baseValue;
    }

    const islandEval = scoreIsland(myPublic.islandCounts, pointCard);
    const missingColors = containerColors.filter((c) => myPublic.islandCounts[c] === 0);
    const marginalColorValue = {} as Record<ContainerColor, number>;
    for (let i = 0; i < containerColors.length; i++) {
        const color = containerColors[i];
        marginalColorValue[color] = marginalIslandValue(myPublic.islandCounts, [color], pointCard);
    }

    const ownedFactoryColors = new Set(me.factories.map((f) => f.color));
    const buildableFactoryColors =
        me.factories.length < 4
            ? containerColors.filter((c) => !ownedFactoryColors.has(c) && pipeline[c].factoriesLeft > 0)
            : [];

    const shipAuctionEstimate =
        myPublic.shipCargo.length > 0
            ? estimateAuctionOutcome(players, viewerId, myPublic.shipCargo, endgameProximity)
            : null;

    const self: SelfOverviewIR = {
        id: viewerId,
        money: me.money,
        loans: myPublic.loans,
        maxAdditionalLoans: myPublic.maxAdditionalLoans,
        maxLiquidity: myPublic.maxLiquidity,
        interestPerTurn: myPublic.interestPerTurn,
        actions: me.actions,
        didDomesticSale: me.didDomesticSale,
        pointCardIndex: myCardIdx,
        pointCard,
        cardBaseValues,
        topColor: pointCard.containerValues[0].containerColor,
        bonusColor: pointCard.containerValues[1].containerColor,
        trashColor: pointCard.containerValues[4].containerColor,
        islandCounts: myPublic.islandCounts,
        islandScore: islandEval.score,
        cancelledColor: islandEval.cancelledColor,
        hasAllFiveColors: islandEval.hasAllFive,
        missingColors,
        marginalColorValue,
        freeFactorySlots: Math.max(0, myPublic.factoryStoreCapacity - myPublic.factoryStoreCount),
        freeWarehouseSlots: Math.max(0, myPublic.warehouseStoreCapacity - myPublic.warehouseStoreCount),
        freeShipSlots: Math.max(0, 5 - myPublic.shipCargo.length),
        shipAuctionEstimate,
        buildableFactoryColors,
        nextFactoryCost: me.factories.length < 4 ? (me.factories.length + 1) * 3 : null,
        nextWarehouseCost: me.warehouses.length < 5 ? me.warehouses.length + 3 : null,
    };

    // 6. Active auction overview (Bid / AcceptDecline)
    let activeAuction: AuctionEstimate | null = null;
    if (
        (G.phase === Phase.Bid || G.phase === Phase.AcceptDecline) &&
        G.auctioningPlayer !== undefined &&
        G.auctioningPlayer >= 0 &&
        G.auctioningPlayer < n
    ) {
        const aucCargo = players[G.auctioningPlayer].shipCargo;
        activeAuction = estimateAuctionOutcome(players, G.auctioningPlayer, aucCargo, endgameProximity);
    }

    // 7. Offshore overview
    const offshore: OffshoreOverviewIR | null = G.offshoreBank
        ? {
              cashLots: G.offshoreBank.cashLots.slice(),
              containerLots: G.offshoreBank.containerLots.map((lot) => lot.map((c) => c.color)),
              activeAuctions: G.offshoreBank.auctions.map((a) => ({
                  type: a.type,
                  lot: a.lot,
                  bidder: a.bidder,
                  cash: a.cash,
                  containerCount: a.containers.length,
              })),
              calledThisTurn: G.offshoreBank.called,
              wonThisTurn: G.offshoreBank.won,
              pendingDecisionKind: G.offshoreBank.decision ? G.offshoreBank.decision.kind : null,
          }
        : null;

    const averageCash = totalPublicCash / Math.max(1, n);

    return {
        viewerId,
        numPlayers: n,
        round: G.round,
        phase: G.phase,
        stage,
        isOffshore,
        supply: {
            counts: supplyCounts,
            totalLeft,
            initialPerColor,
            colorsEmpty,
            scarcestTwo,
            endgameProximity,
            estimatedRoundsLeft,
        },
        pipeline,
        tableCash: {
            totalPublicCash,
            averageCash,
            totalLoans,
            liquidityIndex: averageCash / 20,
        },
        self,
        players,
        activeAuction,
        offshore,
    };
}

const COLOR_SHORT: Record<ContainerColor, string> = {
    [ContainerColor.Orange]: 'Org',
    [ContainerColor.Brown]: 'Brn',
    [ContainerColor.White]: 'Wht',
    [ContainerColor.Black]: 'Blk',
    [ContainerColor.Tan]: 'Tan',
};

/**
 * Render a compact human-readable situation overview of `GameContextIR`
 * for debugging, playtest inspection, and human-game audits.
 */
export function formatIRSummary(ir: GameContextIR): string {
    const lines: string[] = [];
    lines.push(
        `=== Container IR | P${ir.viewerId} | Round ${ir.round} | Phase=${ir.phase} | Stage=${ir.stage} (${Math.round(
            ir.supply.endgameProximity * 100
        )}% end, ~${ir.supply.estimatedRoundsLeft}r left) ===`
    );
    const supplyStr = containerColors.map((c) => `${COLOR_SHORT[c]}:${ir.supply.counts[c]}`).join(' ');
    lines.push(
        `Supply (${ir.supply.totalLeft} left, scarcest=${ir.supply.scarcestTwo.join('/')}): ${supplyStr} | TableCash=$${
            ir.tableCash.totalPublicCash
        } (avg $${ir.tableCash.averageCash.toFixed(1)}, loans=${ir.tableCash.totalLoans})`
    );
    const s = ir.self;
    const margStr = containerColors
        .map((c) => `${COLOR_SHORT[c]}:${s.marginalColorValue[c] >= 0 ? '+' : ''}${s.marginalColorValue[c]}`)
        .join(' ');
    lines.push(
        `Self P${s.id}: $${s.money} (loans=${s.loans}, maxLiq=$${s.maxLiquidity}, act=${s.actions}) | Card[10=${
            COLOR_SHORT[s.topColor]
        }, 5/10*=${COLOR_SHORT[s.bonusColor]}, 2=${COLOR_SHORT[s.trashColor]}] | Island=$${s.islandScore} (cancel=${
            s.cancelledColor ? COLOR_SHORT[s.cancelledColor] : '-'
        }, 5set=${s.hasAllFiveColors})`
    );
    lines.push(`  Marginal +1: ${margStr}`);
    for (const p of ir.players) {
        const cargo = p.shipCargo.map((c) => COLOR_SHORT[c]).join(',') || '-';
        const isl = containerColors
            .filter((c) => p.islandCounts[c] > 0)
            .map((c) => `${COLOR_SHORT[c]}x${p.islandCounts[c]}`)
            .join(',');
        lines.push(
            `  P${p.id}${p.id === ir.viewerId ? '*' : p.isDropped ? '(drop)' : ' '}: ~$${p.publicCash} L=${p.loans} F=${
                p.factories.length
            }(${p.factoryStoreCount}/${p.factoryStoreCapacity}) W=${p.warehouses}(${p.warehouseStoreCount}/${
                p.warehouseStoreCapacity
            }) Ship@${p.shipPosition}[${cargo}] Isl[${isl || '-'}] est=${p.estimatedScore.toFixed(1)}`
        );
    }
    if (ir.activeAuction) {
        const a = ir.activeAuction;
        lines.push(
            `Active Auction (P${a.auctioneerId}, cargo=[${a.cargo.map((c) => COLOR_SHORT[c]).join(',')}]): expTopBid=$${
                a.expectedHighestBid
            } (2nd=$${a.expectedSecondBid}), accept=$${
                a.expectedAcceptPayout
            }, aucVal=${a.auctioneerMarginalValue.toFixed(1)}`
        );
    }
    return lines.join('\n');
}
