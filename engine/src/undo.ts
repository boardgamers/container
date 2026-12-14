import { cloneDeep, isEqual } from 'lodash';
import { move } from './engine';
import { GameState, Phase } from './gamestate';
import { MoveName } from './move';

// Deliberately opt in only public, deterministic actions. Container has no separate
// buy-ship action: buying cargo from a warehouse and sailing are its ship actions.
const publicMoves = new Set([
    MoveName.Produce,
    MoveName.BuyFactory,
    MoveName.BuyWarehouse,
    MoveName.BuyFromFactory,
    MoveName.BuyFromWarehouse,
    MoveName.Sail,
    MoveName.ArrangeFactory,
    MoveName.ArrangeWarehouse,
    MoveName.DomesticSale,
    MoveName.GetLoan,
    MoveName.PayLoan,
    MoveName.Pass,
]);

// BGS persists JSON: an absent optional field and an undefined field are identical.
// Do not omit any actual state (including secrets, metadata or available moves).
const saved = (G: GameState) => JSON.parse(JSON.stringify(G));

function publicPosition(G: GameState): boolean {
    return (
        !!G &&
        typeof G.seed === 'string' &&
        G.seed !== 'secret' &&
        Array.isArray(G.players) &&
        G.players.length >= 2 &&
        G.players.length <= 5 &&
        G.players.every(
            (p, seat) =>
                p.id === seat &&
                p.isDropped === false &&
                !!p.pointCard &&
                Number.isFinite(p.money) &&
                !p.showBid &&
                !p.showAdditionalBid &&
                p.bid === 0 &&
                p.additionalBid === 0
        ) &&
        G.phase === Phase.Move &&
        Array.isArray(G.hiddenLog) &&
        G.hiddenLog.length === 0 &&
        Array.isArray(G.log) &&
        G.highestBidders.length === 0 &&
        (G.auctioningPlayer == null || G.auctioningPlayer === -1) &&
        Array.isArray(G.currentPlayers) &&
        G.currentPlayers.length === 1 &&
        Number.isInteger(G.currentPlayers[0]) &&
        G.currentPlayers[0] >= 0 &&
        G.currentPlayers[0] < G.players.length &&
        // Bank settlements can reveal insolvency or hand off a seizure decision.
        !G.offshoreBank?.decision &&
        !G.offshoreBank?.auctions.length &&
        !G.analysisCash
    );
}

/** Fail closed: deterministic replay alone does NOT make a random reveal undo-safe. */
export function canUndoPublicHandoff(
    before: GameState,
    after: GameState,
    player: number,
    replay: (G: GameState, options: { to: number }) => GameState
): boolean {
    try {
        if (
            !publicPosition(before) ||
            !publicPosition(after) ||
            !Number.isInteger(player) ||
            player < 0 ||
            player >= before.players.length ||
            before.players.length !== after.players.length ||
            before.newTurn === false ||
            after.newTurn === false ||
            before.currentPlayers[0] !== player ||
            after.currentPlayers.includes(player) ||
            after.log.length <= before.log.length ||
            !isEqual(before.log, after.log.slice(0, before.log.length))
        )
            return false;

        let reconstructed = cloneDeep(before);
        for (const entry of after.log.slice(before.log.length)) {
            // Non-move entries include classic seizures and end-game reveals. No
            // opponent/bot move, even a harmless pass, may be erased by this undo.
            if (
                entry.type !== 'move' ||
                entry.player !== player ||
                !publicMoves.has(entry.move.name) ||
                !publicPosition(reconstructed) ||
                reconstructed.currentPlayers[0] !== player
            )
                return false;

            if (entry.move.name === MoveName.Pass && !reconstructed.offshoreBank) {
                const next = reconstructed.players[(player + 1) % reconstructed.players.length];
                // Check *before* upkeep: even seeded (replayable) seizures reveal
                // randomness, and insolvency can disclose otherwise hidden cash.
                if (next.loans.length > next.money) return false;
            }
            reconstructed = move(reconstructed, cloneDeep(entry.move), player);
            // Also forbid entering and leaving an auction inside a whole-turn buffer.
            if (!publicPosition(reconstructed)) return false;
        }

        return (
            isEqual(saved(reconstructed), saved(after)) &&
            isEqual(saved(replay(after, { to: before.log.length })), saved(before))
        );
    } catch {
        // Malformed/stripped states or historical replay errors never grant undo.
        return false;
    }
}
