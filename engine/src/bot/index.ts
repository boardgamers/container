import { GameState } from '../gamestate';
import { Move } from '../move';
import { BotParams, BOT_PRESETS, DEFAULT_PARAMS } from './params';
import { ApplyMoveFn, BotDecision, chooseBotMove, deterministicFallbackMove } from './search';

export { generateCandidates } from './candidates';
export type { CandidateMove } from './candidates';
export {
    computeOptimalBid,
    evaluateAcceptDecline,
    evaluateState,
    recommendedFactoryPrice,
    recommendedWarehousePrice,
} from './eval';
export {
    buildGameContextIR,
    estimateAuctionOutcome,
    expectedMarginalValueForPlayer,
    formatIRSummary,
    inferOpponentCardBeliefs,
    marginalIslandValue,
    pointCardIndexOf,
    reconstructPublicCash,
    scoreIsland,
} from './ir';
export type {
    AuctionEstimate,
    ColorCounts,
    ColorPipeline,
    GameContextIR,
    GamePhaseStage,
    OffshoreOverviewIR,
    PlayerPublicIR,
    SelfOverviewIR,
} from './ir';
export {
    AGGRESSIVE_BIDDER_PARAMS,
    BALANCED_PARAMS,
    BOT_PRESETS,
    DEFAULT_PARAMS,
    PRODUCER_PARAMS,
    SHIPPER_PARAMS,
} from './params';
export type { BotParams } from './params';
export { chooseBotMove, deterministicFallbackMove, sanitizeProbe } from './search';
export type { ApplyMoveFn, BotDecision, EvaluatedCandidate } from './search';

/**
 * Play one atomic move for `playerId` using the Container bot.
 */
export function playBotMove(
    G: GameState,
    playerId: number,
    applyMove: ApplyMoveFn,
    params: BotParams = DEFAULT_PARAMS
): GameState {
    const decision = chooseBotMove(G, playerId, applyMove, params);
    try {
        return applyMove(G, decision.move, playerId);
    } catch {
        return applyMove(G, deterministicFallbackMove(G, playerId), playerId);
    }
}

/**
 * Play a full committed turn for `playerId` by executing the planned move sequence from
 * `chooseBotMove` (falling back to single-step replanning if the plan stops before a turn boundary).
 * Much faster than replanning from scratch on every atomic step of a multi-step turn!
 */
export function playBotTurn(
    G: GameState,
    playerId: number,
    applyMove: ApplyMoveFn,
    params: BotParams = DEFAULT_PARAMS
): GameState {
    let steps = 0;
    const maxSteps = 500;

    while (steps < maxSteps && G.phase !== 'gameEnd' && G.currentPlayers.includes(playerId)) {
        const decision: BotDecision = chooseBotMove(G, playerId, applyMove, params);
        const plan: Move[] = decision.plan.length > 0 ? decision.plan : [decision.move];

        let appliedAny = false;
        for (let i = 0; i < plan.length && steps < maxSteps; i++) {
            if (G.phase === 'gameEnd' || !G.currentPlayers.includes(playerId)) break;
            try {
                G = applyMove(G, plan[i], playerId);
                appliedAny = true;
                steps++;
                if (G.newTurn !== false) {
                    return G;
                }
            } catch {
                // Replan from the latest legal state if a later step in the cached plan diverged.
                break;
            }
        }

        if (!appliedAny) {
            G = applyMove(G, deterministicFallbackMove(G, playerId), playerId);
            steps++;
            if (G.newTurn !== false) {
                return G;
            }
        }
    }

    return G;
}

export function getPresetParams(name: string): BotParams {
    return BOT_PRESETS[name] ?? DEFAULT_PARAMS;
}
