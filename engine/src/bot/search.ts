import { cloneDeep } from 'lodash';
import pointCards from '../cards';
import { ContainerPiece, GameState, Phase, ShipPosition } from '../gamestate';
import { isLoanReversal, Move, MoveName } from '../move';
import { CandidateMove, generateCandidates } from './candidates';
import { evaluateState } from './eval';
import { buildGameContextIR, GameContextIR, IRProbeHint } from './ir';
import { BotParams, DEFAULT_PARAMS } from './params';

export type ApplyMoveFn = (G: GameState, move: Move, playerNumber: number, fake?: boolean) => GameState;

export interface EvaluatedCandidate {
    move: Move;
    label: string;
    score: number;
    plan: Move[];
}

export interface BotDecision {
    move: Move;
    plan: Move[];
    score: number;
    nodesExpanded: number;
    candidates: EvaluatedCandidate[];
    ir: GameContextIR;
}

/**
 * Deterministic FNV-1a hash for tie-breaking jitter (zero `Math.random()` usage).
 */
function fnv1a32(str: string): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
}

function deterministicJitter(G: GameState, playerId: number, label: string, amplitude: number): number {
    if (amplitude <= 0) return 0;
    const key = `${G.round}:${G.log.length}:${playerId}:${label}`;
    const u = (fnv1a32(key) % 10000) / 10000; // [0, 1)
    return (u - 0.5) * 2 * amplitude;
}

/**
 * Create a secret-sanitized clone of `G` strictly from `playerId`'s public + own-private view.
 * Guarantees lookahead simulations (`applyMove`) can NEVER read opponents' hidden `pointCard`,
 * hidden `money`, unrevealed `bid`/`additionalBid`, `G.seed`, or `G.hiddenLog`.
 */
export function sanitizeProbe(G: GameState, playerId: number, ir: GameContextIR): GameState {
    // Strip the historical log before deep-cloning so within-turn beam probes stay tiny and fast.
    const shallow: GameState = { ...G, log: [], hiddenLog: [], pendingMessages: undefined };
    const copy = cloneDeep(shallow);
    copy.seed = `bot-probe:${G.round}:${G.log.length}`;
    for (let i = 0; i < copy.players.length; i++) {
        if (i === playerId) continue;
        const pl = copy.players[i];
        // Placeholder card (never the real hidden card) so `calculateEndScore` won't crash if a
        // probe move triggers `Phase.GameEnd`. `evaluateState` never reads opponent final money.
        pl.pointCard = pointCards[0];
        pl.money = ir.players[i].publicCash;
        pl.bid = pl.showBid ? pl.bid : 0;
        pl.additionalBid = pl.showAdditionalBid ? pl.additionalBid : 0;
        if (pl.lastMove?.name === MoveName.Bid) pl.lastMove = null;
    }
    return copy;
}

/**
 * Kind-diverse selection: pick the best candidate from each distinct `MoveName` first,
 * then fill remaining slots up to `limit` by `prior`.
 */
function selectKindDiverse(candidates: CandidateMove[], limit: number): CandidateMove[] {
    if (candidates.length <= limit) return candidates;
    const picked: CandidateMove[] = [];
    const pickedSet = new Set<number>();
    const seenKinds = new Set<MoveName>();

    // Pass 1: top candidate of each distinct MoveName
    for (let i = 0; i < candidates.length && picked.length < limit; i++) {
        const c = candidates[i];
        if (!seenKinds.has(c.kind)) {
            seenKinds.add(c.kind);
            picked.push(c);
            pickedSet.add(i);
        }
    }

    // Pass 2: fill remaining slots by highest prior
    for (let i = 0; i < candidates.length && picked.length < limit; i++) {
        if (!pickedSet.has(i)) {
            picked.push(candidates[i]);
            pickedSet.add(i);
        }
    }

    return picked;
}

/**
 * Guaranteed deterministic legal fallback move in case every candidate fails dry-run.
 */
export function deterministicFallbackMove(G: GameState, playerId: number): Move {
    const player = G.players[playerId];
    const moves = player.availableMoves!;

    if (G.offshoreBank && G.phase === Phase.BankDecision) {
        const name = Object.keys(moves)[0] as MoveName;
        const data = moves[name]![0] as ContainerPiece;
        if (name === MoveName.ReturnBankContainer) {
            const escrow = G.offshoreBank.decision?.containers.find((c) => c.container.piece.id === data.id);
            const price = escrow ? escrow.container.price : 2;
            return { name, data, extraData: { price } };
        }
        return { name, data } as Move;
    }

    if (G.phase === Phase.Bid) {
        return { name: MoveName.Bid, data: true, extraData: { price: 0 } };
    }

    if (G.phase === Phase.AcceptDecline) {
        return { name: MoveName.Accept, data: G.highestBidders[0] };
    }

    // Forced Produce continuation: must finish producing before Pass is legal.
    if (moves[MoveName.Produce]?.length && !moves[MoveName.Pass]) {
        const color = moves[MoveName.Produce]![0];
        const piece = G.containersLeft.find((c) => c.color === color)!;
        return { name: MoveName.Produce, data: color, extraData: { piece, price: 2 } };
    }

    if (moves[MoveName.Pass]?.length) {
        return { name: MoveName.Pass, data: true };
    }

    // Last resort: first available move with safe defaults.
    const firstKey = Object.keys(moves)[0] as MoveName;
    const firstData: any = moves[firstKey]![0];
    switch (firstKey) {
        case MoveName.Produce: {
            const piece = G.containersLeft.find((c) => c.color === firstData)!;
            return { name: MoveName.Produce, data: firstData, extraData: { piece, price: 2 } };
        }
        case MoveName.BuyFactory:
            return {
                name: MoveName.BuyFactory,
                data: firstData,
                extraData: G.factoriesLeft.find((f) => f.color === firstData)!,
            };
        case MoveName.BuyWarehouse:
            return { name: MoveName.BuyWarehouse, data: firstData, extraData: G.warehousesLeft[0] };
        case MoveName.BuyFromFactory:
            return { name: MoveName.BuyFromFactory, data: firstData, extraData: { price: 3 } };
        case MoveName.ArrangeFactory:
            return { name: MoveName.ArrangeFactory, data: firstData, extraData: { price: 2 } };
        case MoveName.ArrangeWarehouse:
            return { name: MoveName.ArrangeWarehouse, data: firstData, extraData: { price: 3 } };
        default:
            return { name: firstKey, data: firstData } as Move;
    }
}

function tryApply(applyMove: ApplyMoveFn, state: GameState, move: Move, playerId: number): GameState | null {
    try {
        return applyMove(cloneDeep(state), move, playerId, false);
    } catch {
        return null;
    }
}

/**
 * Check if `playerId`'s turn has ended in `state` (committed turn boundary, phase switch, or game end).
 */
function turnFinished(state: GameState, playerId: number): boolean {
    return state.phase === Phase.GameEnd || !state.currentPlayers.includes(playerId) || state.newTurn !== false;
}

interface BeamNode {
    state: GameState;
    plan: Move[];
    firstMove: Move;
    firstLabel: string;
    score: number;
    finished: boolean;
}

/**
 * Choose the best move (and full planned turn sequence) for `playerId` in `G`.
 * Uses direct economic evaluation for single-step phases (`Bid`, `AcceptDecline`, `BankDecision`)
 * and deterministic bounded within-turn beam search for `Phase.Move`.
 */
export function chooseBotMove(
    G: GameState,
    playerId: number,
    applyMove: ApplyMoveFn,
    params: BotParams = DEFAULT_PARAMS
): BotDecision {
    const ir = buildGameContextIR(G, playerId);
    const probeHint: IRProbeHint = {
        useSanitizedProbeMoney: true,
        cachedBeliefs: ir.players.map((p) => p.cardBeliefs),
        frozenClock: {
            endgameProximity: ir.supply.endgameProximity,
            estimatedRoundsLeft: ir.supply.estimatedRoundsLeft,
        },
    };
    const probeRoot = sanitizeProbe(G, playerId, ir);
    const rootCandidates = generateCandidates(probeRoot, playerId, ir, params);

    // Non-Move phases (Bid, AcceptDecline, BankDecision): single decision, fast dry-run check.
    if (G.phase !== Phase.Move) {
        const evaluated: EvaluatedCandidate[] = [];
        for (const cand of rootCandidates) {
            const next = tryApply(applyMove, probeRoot, cand.move, playerId);
            if (!next) continue;
            evaluated.push({
                move: cand.move,
                label: cand.label,
                score: cand.prior,
                plan: [cand.move],
            });
        }
        if (evaluated.length > 0) {
            evaluated.sort((a, b) => b.score - a.score);
            const best = evaluated[0];
            return {
                move: best.move,
                plan: best.plan,
                score: best.score,
                nodesExpanded: evaluated.length,
                candidates: evaluated,
                ir,
            };
        }
        const fb = deterministicFallbackMove(G, playerId);
        return { move: fb, plan: [fb], score: 0, nodesExpanded: 0, candidates: [], ir };
    }

    // --- Phase.Move: Deterministic bounded within-turn beam search ---
    let nodesExpanded = 0;
    const maxNodes = Math.max(12, params.maxSearchNodes);
    const beamWidth = Math.max(3, params.beamWidth);
    const maxDepth = Math.max(2, params.maxTurnDepth);

    const rootSelected = selectKindDiverse(rootCandidates, Math.min(beamWidth + 3, 12));
    let frontier: BeamNode[] = [];
    const completedByRoot = new Map<string, BeamNode>();

    const recordCompleted = (node: BeamNode) => {
        const prev = completedByRoot.get(node.firstLabel);
        if (!prev || node.score > prev.score) {
            completedByRoot.set(node.firstLabel, node);
        }
    };

    // Depth 1 expansion
    for (const cand of rootSelected) {
        if (nodesExpanded >= maxNodes) break;
        const next = tryApply(applyMove, probeRoot, cand.move, playerId);
        if (!next) continue;
        nodesExpanded++;

        const done = turnFinished(next, playerId);
        const evalHint =
            next.phase === Phase.GameEnd
                ? { ...probeHint, preEndPublicCash: probeRoot.players.map((p) => p.money) }
                : probeHint;
        const rawScore = evaluateState(next, playerId, params, undefined, evalHint);
        const score = rawScore + deterministicJitter(G, playerId, cand.label, params.tieBreakJitter);

        const node: BeamNode = {
            state: next,
            plan: [cand.move],
            firstMove: cand.move,
            firstLabel: cand.label,
            score,
            finished: done,
        };

        if (done) {
            recordCompleted(node);
        } else {
            frontier.push(node);
        }
    }

    // Kind-diverse frontier pruning so duplicate BuyFactory / Produce color variants cannot
    // evict multi-step shipping openers (`Sail(OpenSea) -> Sail(Harbor) -> BuyWH` or `Sail(OpenSea) -> Sail(Island)`).
    const pruneFrontierDiverse = (nodes: BeamNode[], width: number): BeamNode[] => {
        nodes.sort((a, b) => b.score - a.score);
        if (nodes.length <= width) return nodes;
        const kept: BeamNode[] = [];
        const used = new Set<number>();
        const seenKinds = new Set<MoveName>();
        // Pass 1: keep the highest-scoring node for each distinct root MoveName.
        for (let i = 0; i < nodes.length && kept.length < width; i++) {
            const k = nodes[i].firstMove.name;
            if (!seenKinds.has(k)) {
                seenKinds.add(k);
                kept.push(nodes[i]);
                used.add(i);
            }
        }
        // Pass 2: fill remaining beam slots by score.
        for (let i = 0; i < nodes.length && kept.length < width; i++) {
            if (!used.has(i)) {
                kept.push(nodes[i]);
                used.add(i);
            }
        }
        return kept;
    };

    frontier = pruneFrontierDiverse(frontier, beamWidth);

    // Depths 2..maxDepth: complete multi-step turns (Produce chains, Sail -> BuyWH -> Sail, Loan -> Buy, etc.)
    for (let depth = 2; depth <= maxDepth && frontier.length > 0 && nodesExpanded < maxNodes; depth++) {
        const nextFrontier: BeamNode[] = [];
        const perNodeChildren = Math.max(2, Math.floor((maxNodes - nodesExpanded) / Math.max(1, frontier.length)));

        for (const parent of frontier) {
            if (nodesExpanded >= maxNodes) break;

            const parentIR = buildGameContextIR(parent.state, playerId, probeHint);
            const rawChildren = generateCandidates(parent.state, playerId, parentIR, params);
            const lastMove = parent.plan[parent.plan.length - 1];

            // Filter out meaningless immediate loan reversals or pointless harbor visits with 0 buys.
            const sailedToHarborWithoutBuying =
                lastMove.name === MoveName.Sail &&
                lastMove.data !== ShipPosition.OpenSea &&
                lastMove.data !== ShipPosition.Island;
            const filtered = rawChildren.filter((c) => {
                if (isLoanReversal(lastMove, c.move)) return false;
                if (sailedToHarborWithoutBuying && c.move.name === MoveName.Pass) return false;
                if (
                    sailedToHarborWithoutBuying &&
                    c.move.name === MoveName.Sail &&
                    c.move.data === ShipPosition.OpenSea
                ) {
                    return false;
                }
                return true;
            });

            // Always allow Pass to complete a turn cleanly!
            const children = selectKindDiverse(filtered, Math.min(perNodeChildren, 5));
            const passCand = filtered.find((c) => c.kind === MoveName.Pass);
            if (passCand && !children.some((c) => c.kind === MoveName.Pass)) {
                children.push(passCand);
            }

            for (const cand of children) {
                if (nodesExpanded >= maxNodes) break;
                const next = tryApply(applyMove, parent.state, cand.move, playerId);
                if (!next) continue;
                nodesExpanded++;

                const done = turnFinished(next, playerId);
                const evalHint =
                    next.phase === Phase.GameEnd
                        ? { ...probeHint, preEndPublicCash: parent.state.players.map((p) => p.money) }
                        : probeHint;
                const rawScore = evaluateState(next, playerId, params, undefined, evalHint);
                const score = rawScore + deterministicJitter(G, playerId, parent.firstLabel, params.tieBreakJitter);

                const childNode: BeamNode = {
                    state: next,
                    plan: [...parent.plan, cand.move],
                    firstMove: parent.firstMove,
                    firstLabel: parent.firstLabel,
                    score,
                    finished: done,
                };

                if (done) {
                    recordCompleted(childNode);
                } else {
                    nextFrontier.push(childNode);
                }
            }
        }

        frontier = pruneFrontierDiverse(nextFrontier, beamWidth);
    }

    // Any remaining unfinished frontier nodes get closed out with Pass (if legal) so every root
    // branch is compared on an apples-to-apples end-of-turn footing.
    for (const node of frontier) {
        const last = node.plan[node.plan.length - 1];
        if (last.name === MoveName.Sail && last.data !== ShipPosition.OpenSea && last.data !== ShipPosition.Island) {
            continue;
        }
        const moves = node.state.players[playerId]?.availableMoves;
        if (moves?.[MoveName.Pass]?.length) {
            const passMove: Move = { name: MoveName.Pass, data: true };
            const passed = tryApply(applyMove, node.state, passMove, playerId);
            if (passed) {
                nodesExpanded++;
                const evalHint =
                    passed.phase === Phase.GameEnd
                        ? { ...probeHint, preEndPublicCash: node.state.players.map((p) => p.money) }
                        : probeHint;
                const rawScore = evaluateState(passed, playerId, params, undefined, evalHint);
                recordCompleted({
                    ...node,
                    state: passed,
                    plan: [...node.plan, passMove],
                    score: rawScore + deterministicJitter(G, playerId, node.firstLabel, params.tieBreakJitter),
                    finished: true,
                });
                continue;
            }
        }
        recordCompleted(node);
    }

    const evaluated: EvaluatedCandidate[] = Array.from(completedByRoot.values())
        .map((n) => ({
            move: n.firstMove,
            label: n.firstLabel,
            score: n.score,
            plan: n.plan,
        }))
        .sort((a, b) => b.score - a.score);

    // Authoritative dry-run against the real state `G` for the top ranked moves.
    for (let i = 0; i < Math.min(evaluated.length, 10); i++) {
        const cand = evaluated[i];
        const ok = tryApply(applyMove, G, cand.move, playerId);
        if (ok) {
            return {
                move: cand.move,
                plan: cand.plan,
                score: cand.score,
                nodesExpanded,
                candidates: evaluated,
                ir,
            };
        }
    }

    const fb = deterministicFallbackMove(G, playerId);
    return { move: fb, plan: [fb], score: 0, nodesExpanded, candidates: evaluated, ir };
}
