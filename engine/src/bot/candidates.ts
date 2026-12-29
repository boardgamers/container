import { ContainerColor, ContainerPiece, GameState, Phase, Player, ShipPosition } from '../gamestate';
import { Move, MoveName } from '../move';
import { computeOptimalBid, evaluateAcceptDecline, recommendedFactoryPrice, recommendedWarehousePrice } from './eval';
import { GameContextIR, marginalIslandValue } from './ir';
import { BotParams } from './params';

export interface CandidateMove {
    move: Move;
    kind: MoveName;
    /** Fast 1-ply prior score for beam ordering & kind-diverse selection. */
    prior: number;
    label: string;
}

function harborOwnerId(pos: ShipPosition): number | null {
    if (!pos.startsWith('playerHarbor')) return null;
    const id = parseInt(pos[12], 10);
    return Number.isInteger(id) ? id : null;
}

/**
 * Generate bounded, deduplicated, high-signal candidate moves for `playerId` in `G`.
 * Guaranteed to emit at least 1 legal move whenever `player.availableMoves` is non-empty.
 */
export function generateCandidates(
    G: GameState,
    playerId: number,
    ir: GameContextIR,
    params: BotParams
): CandidateMove[] {
    const player: Player = G.players[playerId];
    const moves = player.availableMoves;
    if (!moves) return [];

    // --- Phase.BankDecision (Offshore Island) ---
    if (G.offshoreBank && G.phase === Phase.BankDecision) {
        return generateBankDecisionCandidates(G, playerId, ir, params);
    }

    // --- Phase.Bid ---
    if (G.phase === Phase.Bid) {
        const isTieBreak = G.highestBidders.length > 0;
        const alreadyBid = isTieBreak ? player.bid : 0;
        const { targetTotalBid, needsLoan } = computeOptimalBid(G, playerId, ir, params);

        if (needsLoan && moves[MoveName.GetLoan]?.length) {
            return [
                {
                    move: { name: MoveName.GetLoan, data: true },
                    kind: MoveName.GetLoan,
                    prior: 100,
                    label: 'GetLoan(forBid)',
                },
            ];
        }

        const delta = Math.max(0, Math.min(player.money - alreadyBid, targetTotalBid - alreadyBid));
        return [
            {
                move: { name: MoveName.Bid, data: true, extraData: { price: delta } },
                kind: MoveName.Bid,
                prior: 100,
                label: isTieBreak ? `AddBid(+$${delta}, tot=$${alreadyBid + delta})` : `Bid($${delta})`,
            },
        ];
    }

    // --- Phase.AcceptDecline ---
    if (G.phase === Phase.AcceptDecline) {
        const decision = evaluateAcceptDecline(G, playerId, ir, params);
        const out: CandidateMove[] = [];

        if (decision.preferDecline) {
            if (decision.needsLoanForDecline && moves[MoveName.GetLoan]?.length) {
                out.push({
                    move: { name: MoveName.GetLoan, data: true },
                    kind: MoveName.GetLoan,
                    prior: decision.declineScore + 1,
                    label: 'GetLoan(forDecline)',
                });
            } else if (moves[MoveName.Decline]?.length) {
                out.push({
                    move: { name: MoveName.Decline, data: true },
                    kind: MoveName.Decline,
                    prior: decision.declineScore,
                    label: 'Decline',
                });
            }
        }

        if (moves[MoveName.Accept]?.includes(decision.bestAcceptBidder)) {
            out.push({
                move: { name: MoveName.Accept, data: decision.bestAcceptBidder },
                kind: MoveName.Accept,
                prior: decision.acceptScore,
                label: `Accept(P${decision.bestAcceptBidder})`,
            });
        } else if (moves[MoveName.Accept]?.length) {
            out.push({
                move: { name: MoveName.Accept, data: moves[MoveName.Accept]![0] },
                kind: MoveName.Accept,
                prior: decision.acceptScore,
                label: `Accept(P${moves[MoveName.Accept]![0]})`,
            });
        }

        if (!decision.preferDecline && moves[MoveName.Decline]?.length) {
            out.push({
                move: { name: MoveName.Decline, data: true },
                kind: MoveName.Decline,
                prior: decision.declineScore,
                label: 'Decline',
            });
        }

        out.sort((a, b) => b.prior - a.prior);
        return out;
    }

    // --- Phase.Move ---
    if (G.phase !== Phase.Move) return [];

    const out: CandidateMove[] = [];
    const s = ir.self;
    const end = ir.supply.endgameProximity;

    // 1. LoadBankContainer (Offshore Island — free pickup on arrival!)
    if (moves[MoveName.LoadBankContainer]?.length) {
        const seenColors = new Set<ContainerColor>();
        for (const piece of moves[MoveName.LoadBankContainer]!) {
            if (seenColors.has(piece.color)) continue;
            seenColors.add(piece.color);
            const marg = s.marginalColorValue[piece.color];
            out.push({
                move: { name: MoveName.LoadBankContainer, data: piece },
                kind: MoveName.LoadBankContainer,
                prior: 25 + marg * 0.4,
                label: `LoadBank(${piece.color})`,
            });
        }
    }

    // 2. Produce (note: if continuing a Produce chain, `moves` ONLY contains Produce)
    if (moves[MoveName.Produce]?.length) {
        for (const color of moves[MoveName.Produce]!) {
            const piece = G.containersLeft.find((c) => c.color === color);
            if (!piece) continue;
            const recPrice = recommendedFactoryPrice(color, ir, params);
            // If continuing a mandatory Produce chain, emit only the best price to keep search fast;
            // on the opening Produce, also consider an alternate price if close.
            const prices = [recPrice];
            if (player.lastMove?.name !== MoveName.Produce && recPrice > 1 && end < 0.7) {
                const alt = recPrice >= 3 ? recPrice - 1 : recPrice + 1;
                if (alt >= 1 && alt <= 4 && !prices.includes(alt)) prices.push(alt);
            }
            const pipe = ir.pipeline[color];
            // When factory store has fewer free slots than factories, prioritize scarce colors so
            // leaders can close out the last 1-2 pieces of a color cleanly!
            const scarceBoost = pipe.inSupply === 1 ? 10 : pipe.inSupply === 2 ? 5 : 0;
            for (const price of prices) {
                const isRec = price === recPrice;
                const prior =
                    (player.lastMove?.name === MoveName.Produce ? 40 : 6 + player.factories.length * 3.5) +
                    scarceBoost +
                    (isRec ? 0.5 : 0) -
                    (end > 0.85 ? 8 : 0);
                out.push({
                    move: { name: MoveName.Produce, data: color, extraData: { piece, price } },
                    kind: MoveName.Produce,
                    prior,
                    label: `Produce(${color}@$${price})`,
                });
            }
        }
        // When in the middle of a forced Produce chain, return immediately (only Produce is legal).
        if (player.lastMove?.name === MoveName.Produce) {
            out.sort((a, b) => b.prior - a.prior);
            return out;
        }
    }

    // 3. BuyFromWarehouse (free right after Sail or chained!)
    if (moves[MoveName.BuyFromWarehouse]?.length) {
        const seen = new Set<string>();
        const isFree = player.lastMove?.name === MoveName.Sail || player.lastMove?.name === MoveName.BuyFromWarehouse;
        for (const opt of moves[MoveName.BuyFromWarehouse]!) {
            const seller = G.players[opt.player];
            const storeItem = seller.containersOnWarehouseStore.find((c) => c.piece.id === opt.piece.id);
            if (!storeItem) continue;
            const key = `${opt.player}:${opt.piece.color}:${storeItem.price}`;
            if (seen.has(key)) continue;
            seen.add(key);

            // Estimate added auction/island value of loading this piece onto our ship.
            const ownMarg = s.marginalColorValue[opt.piece.color];
            const colorDemand = ir.pipeline[opt.piece.color].inSupply <= 4 ? 1.5 : 0;
            const roughProfit = Math.max(ownMarg * 0.55, 5.0 + colorDemand) - storeItem.price;
            out.push({
                move: { name: MoveName.BuyFromWarehouse, data: opt },
                kind: MoveName.BuyFromWarehouse,
                prior: (isFree ? 18 : 8) + roughProfit * 1.4,
                label: `BuyWH(P${opt.player}:${opt.piece.color}@$${storeItem.price})`,
            });
        }
    }

    // 4. BuyFromFactory
    if (moves[MoveName.BuyFromFactory]?.length) {
        const seen = new Set<string>();
        const isFreeChain = player.lastMove?.name === MoveName.BuyFromFactory;
        for (const opt of moves[MoveName.BuyFromFactory]!) {
            const seller = G.players[opt.player];
            const storeItem = seller.containersOnFactoryStore.find((c) => c.piece.id === opt.piece.id);
            if (!storeItem) continue;
            const key = `${opt.player}:${opt.piece.color}:${storeItem.price}`;
            if (seen.has(key)) continue;
            seen.add(key);

            const recPrice = recommendedWarehousePrice(opt.piece.color, storeItem.price, ir, params);
            const margin = recPrice - storeItem.price;
            out.push({
                move: {
                    name: MoveName.BuyFromFactory,
                    data: opt,
                    extraData: { price: recPrice },
                },
                kind: MoveName.BuyFromFactory,
                prior: (isFreeChain ? 14 : 6) + margin * 2.0 - storeItem.price * 0.4,
                label: `BuyFac(P${opt.player}:${opt.piece.color}@$${storeItem.price}->$${recPrice})`,
            });
        }
    }

    // 5. Sail (deduplicate 4 slots per opponent harbor!)
    if (moves[MoveName.Sail]?.length) {
        const seenHarbors = new Set<number>();
        for (const pos of moves[MoveName.Sail]!) {
            if (pos === ShipPosition.Island) {
                const cargoLen = player.ship.containers.length;
                const auc = s.shipAuctionEstimate;
                const expectedGain = auc
                    ? Math.max(auc.expectedAcceptPayout, auc.auctioneerMarginalValue - auc.expectedHighestBid)
                    : cargoLen * 4;
                // Discourage sailing to Island with 1 tiny container early when ship has room, unless rich payout or endgame.
                const smallLoadPen = cargoLen === 1 && end < 0.7 ? -6 : cargoLen === 2 && end < 0.5 ? -2 : 0;
                out.push({
                    move: { name: MoveName.Sail, data: pos },
                    kind: MoveName.Sail,
                    prior: 6 + expectedGain * 0.45 + smallLoadPen + (end >= 0.8 ? 8 : 0),
                    label: `Sail(Island,cargo=${cargoLen})`,
                });
            } else if (pos === ShipPosition.OpenSea) {
                const hasCargo = player.ship.containers.length > 0;
                // Avoid sailing right back to OpenSea if we just sailed to a harbor with nothing bought (unless harbor is empty).
                const owner = harborOwnerId(player.ship.shipPosition);
                const dockedHasAffordable =
                    owner !== null && G.players[owner].containersOnWarehouseStore.some((c) => c.price <= player.money);
                const prior = hasCargo ? 10 + player.ship.containers.length * 1.5 : dockedHasAffordable ? -2 : 5;
                out.push({
                    move: { name: MoveName.Sail, data: pos },
                    kind: MoveName.Sail,
                    prior,
                    label: 'Sail(OpenSea)',
                });
            } else if (pos === ShipPosition.OffshoreBank) {
                if (player.bankHolding && player.bankHolding.length > 0 && player.ship.containers.length < 5) {
                    out.push({
                        move: { name: MoveName.Sail, data: pos },
                        kind: MoveName.Sail,
                        prior: 12 + Math.min(5 - player.ship.containers.length, player.bankHolding.length) * 3,
                        label: `Sail(OffshoreBank,hold=${player.bankHolding.length})`,
                    });
                }
            } else {
                const owner = harborOwnerId(pos);
                if (owner === null || seenHarbors.has(owner)) continue;
                seenHarbors.add(owner);

                const opp = G.players[owner];
                const affordable = opp.containersOnWarehouseStore.filter((c) => c.price <= player.money);
                if (affordable.length === 0 || player.ship.containers.length >= 5) continue;

                const buyableCount = Math.min(5 - player.ship.containers.length, affordable.length);
                const avgPrice = affordable.reduce((sum, c) => sum + c.price, 0) / Math.max(1, affordable.length);
                const prior = 6 + buyableCount * (5.2 - avgPrice) * 1.1;
                out.push({
                    move: { name: MoveName.Sail, data: pos },
                    kind: MoveName.Sail,
                    prior,
                    label: `Sail(P${owner},avail=${buyableCount}@avg$${avgPrice.toFixed(1)})`,
                });
            }
        }
    }

    // 6. BuyFactory
    if (moves[MoveName.BuyFactory]?.length) {
        const cost = (player.factories.length + 1) * 3;
        // Allow buying a factory in endgame if we have surplus cash and it unlocks closing out a scarce color!
        const othersBroke = ir.players.every((p) => p.id === playerId || p.publicCash <= 2);
        const closeoutEligible =
            (end >= 0.72 && player.money >= cost + 4 && ir.supply.scarcestTwo[1] <= 3) ||
            (othersBroke && player.money >= cost + 2);
        if (end < 0.72 || closeoutEligible) {
            for (const color of moves[MoveName.BuyFactory]!) {
                const factory = G.factoriesLeft.find((f) => f.color === color);
                if (!factory) continue;
                const pipe = ir.pipeline[color];
                if (end < 0.72 && !othersBroke && pipe.inSupply <= 2) continue;
                // In closeout mode (endgame or all opponents broke), only consider the scarcest non-empty color(s).
                const minNonEmpty = Math.max(
                    1,
                    ir.supply.scarcestTwo[0] > 0 ? ir.supply.scarcestTwo[0] : ir.supply.scarcestTwo[1]
                );
                if (closeoutEligible && (pipe.inSupply === 0 || pipe.inSupply > Math.max(3, minNonEmpty + 1))) continue;
                const monopolyBonus = pipe.factoriesOwned === 0 ? 4.5 : pipe.factoriesOwned === 1 ? 1.5 : -1;
                const countBonus = player.factories.length === 1 ? 8 : player.factories.length === 2 ? 3.5 : -2;
                out.push({
                    move: { name: MoveName.BuyFactory, data: color, extraData: factory },
                    kind: MoveName.BuyFactory,
                    prior: closeoutEligible
                        ? 15 - pipe.inSupply * 2
                        : countBonus + monopolyBonus + ir.supply.estimatedRoundsLeft * 0.65 - cost * 0.7,
                    label: `BuyFactory(${color},$${cost})`,
                });
            }
        }
    }

    // 7. BuyWarehouse
    if (moves[MoveName.BuyWarehouse]?.length && end < 0.75) {
        const wh = G.warehousesLeft[0];
        if (wh) {
            const cost = player.warehouses.length + 3;
            const countBonus =
                player.warehouses.length === 1
                    ? 8
                    : player.warehouses.length === 2
                    ? 4
                    : player.warehouses.length === 3
                    ? 1
                    : -3;
            out.push({
                move: { name: MoveName.BuyWarehouse, data: true, extraData: wh },
                kind: MoveName.BuyWarehouse,
                prior: countBonus + ir.supply.estimatedRoundsLeft * 0.5 - cost * 0.6,
                label: `BuyWarehouse($${cost})`,
            });
        }
    }

    // 8. CallBank (Offshore Island)
    if (G.offshoreBank && moves[MoveName.CallBank]?.length) {
        const bankOffers = generateCallBankCandidates(G, playerId, ir, params);
        out.push(...bankOffers);
    }

    // 9. ArrangeFactory / ArrangeWarehouse (only when free or when pricing is genuinely off!)
    if (moves[MoveName.ArrangeFactory]?.length) {
        const isFree = player.lastMove?.name === MoveName.Produce || player.lastMove?.name === MoveName.ArrangeFactory;
        for (const piece of moves[MoveName.ArrangeFactory]!) {
            const current = player.containersOnFactoryStore.find((c) => c.piece.id === piece.id);
            if (!current) continue;
            const rec = recommendedFactoryPrice(piece.color, ir, params);
            if (current.price === rec) continue;
            // Allow repricing down to $2 in late game even if delta is only $1 ($3 -> $2).
            const lateClearance = end > 0.65 && current.price >= 3 && rec === 2;
            if (!isFree && !lateClearance && Math.abs(current.price - rec) < 2) continue;
            out.push({
                move: { name: MoveName.ArrangeFactory, data: piece, extraData: { price: rec } },
                kind: MoveName.ArrangeFactory,
                prior: isFree ? 7 : 1,
                label: `ArrangeFac(${piece.color}:$${current.price}->$${rec})`,
            });
            if (out.filter((c) => c.kind === MoveName.ArrangeFactory).length >= 2) break;
        }
    }

    if (moves[MoveName.ArrangeWarehouse]?.length) {
        const isFree =
            player.lastMove?.name === MoveName.BuyFromFactory || player.lastMove?.name === MoveName.ArrangeWarehouse;
        for (const piece of moves[MoveName.ArrangeWarehouse]!) {
            const current = player.containersOnWarehouseStore.find((c) => c.piece.id === piece.id);
            if (!current) continue;
            const rec = recommendedWarehousePrice(piece.color, Math.max(1, current.price - 2), ir, params);
            if (current.price === rec) continue;
            if (!isFree && Math.abs(current.price - rec) < 2) continue;
            out.push({
                move: { name: MoveName.ArrangeWarehouse, data: piece, extraData: { price: rec } },
                kind: MoveName.ArrangeWarehouse,
                prior: isFree ? 7 : 1,
                label: `ArrangeWH(${piece.color}:$${current.price}->$${rec})`,
            });
            if (out.filter((c) => c.kind === MoveName.ArrangeWarehouse).length >= 2) break;
        }
    }

    // 10. GetLoan / PayLoan (free of action cost — gate tightly so search doesn't spam loans)
    if (moves[MoveName.GetLoan]?.length) {
        // Only consider borrowing when liquidity is low enough that +$10 unlocks meaningful actions.
        if (player.money < 12 && player.actions > 0) {
            const prior = player.money <= 2 ? 12 : player.money <= 5 ? 6 : 2;
            out.push({
                move: { name: MoveName.GetLoan, data: true },
                kind: MoveName.GetLoan,
                prior,
                label: 'GetLoan',
            });
        }
    }

    if (moves[MoveName.PayLoan]?.length) {
        // Paying a loan is great when we have surplus cash above working capital or at endgame.
        const shouldConsider = player.money >= 15 || (end >= 0.7 && player.money >= 10) || player.actions === 0;
        if (shouldConsider) {
            const prior = player.money >= 18 || end >= 0.75 ? 14 : 5;
            out.push({
                move: { name: MoveName.PayLoan, data: true },
                kind: MoveName.PayLoan,
                prior,
                label: 'PayLoan',
            });
        }
    }

    // 11. DomesticSale (free at turn start; strictly for true cash emergencies or bankrupt-opponent closeout —
    // top human players almost never return containers to supply when solvent!)
    if (moves[MoveName.DomesticSale]?.length) {
        const desperateCash = player.money <= 1 || player.money < s.interestPerTurn;
        const othersBroke = ir.players.every((p) => p.id === playerId || p.publicCash <= 2);
        const stuckCloseout = othersBroke && player.containersOnFactoryStore.length > 0 && s.freeFactorySlots === 0;
        if (desperateCash || stuckCloseout) {
            const seenColor = new Set<ContainerColor>();
            for (const piece of moves[MoveName.DomesticSale]!) {
                if (seenColor.has(piece.color)) continue;
                seenColor.add(piece.color);
                out.push({
                    move: { name: MoveName.DomesticSale, data: piece },
                    kind: MoveName.DomesticSale,
                    prior: desperateCash ? 9 : 4,
                    label: `DomesticSale(${piece.color})`,
                });
            }
        }
    }

    // 12. Pass (always legal in Move phase)
    if (moves[MoveName.Pass]?.length) {
        out.push({
            move: { name: MoveName.Pass, data: true },
            kind: MoveName.Pass,
            prior: player.actions === 0 ? 10 : -4,
            label: 'Pass',
        });
    }

    out.sort((a, b) => b.prior - a.prior);
    return out;
}

function generateCallBankCandidates(
    G: GameState,
    playerId: number,
    ir: GameContextIR,
    _params: BotParams
): CandidateMove[] {
    const b = G.offshoreBank!;
    const player = G.players[playerId];
    const offers = player.availableMoves?.[MoveName.CallBank];
    if (!offers?.length) return [];

    const out: CandidateMove[] = [];
    const s = ir.self;
    const end = ir.supply.endgameProximity;

    for (const data of offers) {
        const active = b.auctions.find((a) => a.type === data.type);
        if (data.type === 'containers') {
            const lotPieces = b.containerLots[data.lot];
            if (lotPieces.length === 0) continue;
            const minCash = (active?.cash || 0) + 1;
            const totalBacklog = lotPieces.length + (player.bankHolding?.length || 0);
            if (totalBacklog > 6 || minCash > player.money) continue;

            // Value the lot by its actual colors (own marginal value + $3-$4 shipping EV).
            const lotColors = lotPieces.map((p) => p.color);
            const ownVal = marginalIslandValue(s.islandCounts, lotColors, s.pointCard);
            const estValue = Math.max(lotPieces.length * 3.2, ownVal * 0.55);
            const profit = estValue - minCash;
            if (profit >= 1.5 && player.money - minCash >= (end > 0.7 ? 0 : 2)) {
                out.push({
                    move: { name: MoveName.CallBank, data, extraData: { cash: minCash } },
                    kind: MoveName.CallBank,
                    prior: 6 + profit * 1.3,
                    label: `CallBank(contLot${data.lot + 1},$${minCash})`,
                });
            }
        } else {
            const cashPrize = b.cashLots[data.lot];
            const needed = (active?.containers.length || 0) + 1;
            const stock = [
                ...player.containersOnFactoryStore.map((c) => ({
                    piece: c.piece,
                    oppCost: Math.max(1.8, c.price * 0.85),
                })),
                ...player.containersOnWarehouseStore.map((c) => ({
                    piece: c.piece,
                    oppCost: Math.max(2.5, c.price * 0.85),
                })),
            ].sort((a, bItem) => a.oppCost - bItem.oppCost);

            if (stock.length < needed) continue;
            const payment = stock.slice(0, needed);
            const totalCost = payment.reduce((sum, item) => sum + item.oppCost, 0);
            const profit = cashPrize - totalCost;
            if (profit >= 1.5) {
                out.push({
                    move: {
                        name: MoveName.CallBank,
                        data,
                        extraData: { containers: payment.map((x) => x.piece.id) },
                    },
                    kind: MoveName.CallBank,
                    prior: 6 + profit * 1.4,
                    label: `CallBank(cashLot${data.lot + 1}=$${cashPrize},pay=${needed})`,
                });
            }
        }
    }

    return out;
}

function generateBankDecisionCandidates(
    G: GameState,
    playerId: number,
    ir: GameContextIR,
    params: BotParams
): CandidateMove[] {
    const player = G.players[playerId];
    const moves = player.availableMoves!;
    const decision = G.offshoreBank?.decision;
    if (!decision) return [];

    const out: CandidateMove[] = [];

    if (moves[MoveName.ReturnBankContainer]?.length) {
        const piece = moves[MoveName.ReturnBankContainer]![0];
        const escrow = decision.containers.find((c) => c.container.piece.id === piece.id);
        const district = escrow?.district || 'factory';
        const price =
            district === 'warehouse'
                ? recommendedWarehousePrice(piece.color, Math.max(1, (escrow?.container.price || 3) - 2), ir, params)
                : recommendedFactoryPrice(piece.color, ir, params);
        out.push({
            move: { name: MoveName.ReturnBankContainer, data: piece, extraData: { price } },
            kind: MoveName.ReturnBankContainer,
            prior: 10,
            label: `ReturnBank(${piece.color}@$${price})`,
        });
        return out;
    }

    if (moves[MoveName.DistributeBankContainer]?.length) {
        // Prefer distributing lower-value colors into earlier slots if multiple colors exist.
        const pieces = moves[MoveName.DistributeBankContainer]!.slice().sort(
            (a, b) => ir.self.marginalColorValue[a.color] - ir.self.marginalColorValue[b.color]
        );
        const piece: ContainerPiece = pieces[0];
        out.push({
            move: { name: MoveName.DistributeBankContainer, data: piece },
            kind: MoveName.DistributeBankContainer,
            prior: 10,
            label: `DistributeBank(${piece.color})`,
        });
        return out;
    }

    if (moves[MoveName.SeizeBankContainer]?.length) {
        // Seize the container most valuable to the debtor (or to us if we may bid on the bank lot).
        const debtor = decision.debtor !== undefined ? ir.players[decision.debtor] : null;
        const pieces = moves[MoveName.SeizeBankContainer]!.slice().sort((a, b) => {
            const valA = debtor ? marginalIslandValue(debtor.islandCounts, [a.color], ir.self.pointCard) : 0;
            const valB = debtor ? marginalIslandValue(debtor.islandCounts, [b.color], ir.self.pointCard) : 0;
            return valB - valA || ir.self.marginalColorValue[b.color] - ir.self.marginalColorValue[a.color];
        });
        out.push({
            move: { name: MoveName.SeizeBankContainer, data: pieces[0] },
            kind: MoveName.SeizeBankContainer,
            prior: 10,
            label: `SeizeBank(${pieces[0].color})`,
        });
        return out;
    }

    return out;
}
