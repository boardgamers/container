import { expect } from 'chai';
import { cloneDeep } from 'lodash';
import * as wrapper from '../wrapper';
import { bidRevision } from './choice-revisions';
import { move as atomicMove, setup } from './engine';
import { GameState, Phase, ShipPosition } from './gamestate';
import { Move, MoveName } from './move';

const getLoan: Move = { name: MoveName.GetLoan, data: true };
const payLoan: Move = { name: MoveName.PayLoan, data: true };
const pass: Move = { name: MoveName.Pass, data: true };

describe('wrapper (tentative turns)', () => {
    /**
     * Simulates the platform: `saved` only ever advances when `toSave` returns the
     * state (committed); tentative states are discarded, like the game server does.
     */
    class Platform {
        saved: GameState;
        logLengths: number[] = [];

        constructor(players = 2, seed = 'wrapper-test') {
            this.saved = setup(players, {}, seed);
            this.logLengths.push(wrapper.logLength(this.saved));
        }

        /** Replay a turn buffer from the saved state, persist only if committed. */
        async send(moves: Move | Move[], player: number): Promise<{ result: GameState; saved: boolean }> {
            const result = await wrapper.move(cloneDeep(this.saved), moves, player);
            const toSave = wrapper.toSave(result);

            if (toSave) {
                this.saved = toSave;
                this.logLengths.push(wrapper.logLength(this.saved));
            }

            return { result, saved: !!toSave };
        }
    }

    it('should keep mid-turn states tentative and commit when the turn completes', async () => {
        const platform = new Platform();
        const A = platform.saved.currentPlayers[0];

        // Mid-turn move: still undoable, must not be saved
        const mid = await platform.send([getLoan], A);
        expect(mid.saved).to.be.false;
        expect(mid.result.newTurn).to.be.false;
        expect(wrapper.toSave(mid.result)).to.be.undefined;
        // ...but the tentative state did apply the move for the player's preview
        expect(mid.result.players[A].loans).to.have.length(1);

        // The tentative state was NOT persisted
        expect(platform.saved.players[A].loans).to.have.length(0);

        // Completed turn: the full buffer replays from the saved state and commits
        const full = await platform.send([getLoan, pass], A);
        expect(full.saved).to.be.true;
        expect(full.result.newTurn).to.be.true;
        expect(platform.saved.players[A].loans).to.have.length(1);
        expect(platform.saved.currentPlayers).to.not.include(A);
    });

    it('should accept a bare move object as a one-element buffer', async () => {
        const base = setup(2, {}, 'wrapper-test');
        const A = base.currentPlayers[0];

        const fromObject = await wrapper.move(cloneDeep(base), pass, A);
        const fromArray = await wrapper.move(cloneDeep(base), [pass], A);

        expect(JSON.parse(JSON.stringify(fromObject))).to.deep.equal(JSON.parse(JSON.stringify(fromArray)));
        expect(wrapper.toSave(fromObject)).to.not.be.undefined;
    });

    it('should not save an empty buffer and not grant it any progress', async () => {
        const base = setup(2, {}, 'wrapper-test');
        const A = base.currentPlayers[0];

        const result = await wrapper.move(cloneDeep(base), [], A);
        expect(wrapper.toSave(result)).to.be.undefined;
        expect(wrapper.logLength(result)).to.equal(wrapper.logLength(base));
    });

    it('should cancel repeated loan reversals without growing the log or committing a turn', async () => {
        const base = setup(3, {}, 'loan-reversal');
        const A = base.currentPlayers[0];
        const moves: Move[] = [];
        for (let i = 0; i < 100; i++) moves.push(getLoan, payLoan);
        const result = await wrapper.move(cloneDeep(base), moves, A);
        expect(result).to.deep.equal({ ...base, newTurn: false });
        expect(wrapper.toSave(result)).to.be.undefined;
        const committed = await wrapper.move(cloneDeep(base), [...moves, pass], A);
        expect(committed).to.deep.equal(await wrapper.move(cloneDeep(base), pass, A));
    });

    it('should cancel a repayment followed by a loan without erasing the older loan history', async () => {
        const platform = new Platform(2, 'repay-reversal');
        const A = platform.saved.currentPlayers[0];
        await platform.send([getLoan, pass], A);
        await platform.send(pass, platform.saved.currentPlayers[0]);
        const base = cloneDeep(platform.saved);
        const result = await wrapper.move(cloneDeep(base), [payLoan, getLoan], A);
        expect(result).to.deep.equal({ ...base, newTurn: false });
        expect(result.players[A].loans).to.have.length(1);
        expect(wrapper.toSave(result)).to.be.undefined;
    });

    it('should unwind two loans one at a time', async () => {
        const base = setup(3, {}, 'nested-loans');
        const A = base.currentPlayers[0];
        const one = await wrapper.move(cloneDeep(base), [getLoan, getLoan, payLoan], A);
        expect(one).to.deep.equal(await wrapper.move(cloneDeep(base), getLoan, A));
        const none = await wrapper.move(cloneDeep(base), [getLoan, getLoan, payLoan, payLoan], A);
        expect(none).to.deep.equal({ ...base, newTurn: false });
    });

    it('should keep loans separated by another action', async () => {
        const base = setup(3, {}, 'use-loan');
        const A = base.currentPlayers[0];
        const purchase: Move = { name: MoveName.BuyWarehouse, data: true, extraData: base.warehousesLeft[0] };
        const moves = [getLoan, purchase, payLoan];
        const result = await wrapper.move(cloneDeep(base), moves, A);
        let expected = cloneDeep(base);
        for (const action of moves) expected = atomicMove(expected, action, A);
        expect(result).to.deep.equal(expected);
        expect(result.log.length).to.equal(base.log.length + 3);
    });

    it('should validate cancelled moves and still reject crossing a turn boundary', async () => {
        const base = setup(3, {}, 'invalid-reversal');
        const A = base.currentPlayers[0];
        for (const actions of [
            [payLoan, getLoan],
            [getLoan, getLoan, getLoan, payLoan, payLoan, payLoan],
            [pass, getLoan, payLoan],
        ]) {
            let error: Error | undefined;
            try {
                await wrapper.move(cloneDeep(base), actions, A);
            } catch (e) {
                error = e as Error;
            }
            expect(error, 'invalid moves cannot disappear through cancellation').to.be.instanceOf(Error);
        }
    });

    it('should preserve loan reversals when replaying already committed history', () => {
        let state = setup(3, {}, 'legacy-loan-log');
        state.players.forEach((player) => (player.name = `Player ${player.id}`));
        const A = state.currentPlayers[0];
        for (const action of [getLoan, payLoan, pass]) state = atomicMove(state, action, A);
        expect(wrapper.replay(state)).to.deep.equal(state);
    });

    it('should make undo-by-truncation equivalent to never having made the popped move', async () => {
        const base = setup(2, {}, 'wrapper-test');
        const A = base.currentPlayers[0];

        // Replaying a shortened buffer from the committed base...
        const shortened = await wrapper.move(cloneDeep(base), [getLoan], A);
        // ...equals never having made the popped move at all
        const straight = await wrapper.move(cloneDeep(base), [getLoan], A);
        expect(JSON.parse(JSON.stringify(shortened))).to.deep.equal(JSON.parse(JSON.stringify(straight)));

        // Popping the whole buffer needs no server call at all: the saved state is the
        // turn start. Taking a loan, undoing it (nothing sent), then passing yields the
        // exact same committed state as passing right away.
        const passedAfterUndo = await wrapper.move(cloneDeep(base), [pass], A);
        const passedDirectly = await wrapper.move(cloneDeep(base), [pass], A);
        expect(JSON.parse(JSON.stringify(wrapper.toSave(passedAfterUndo)))).to.deep.equal(
            JSON.parse(JSON.stringify(wrapper.toSave(passedDirectly)))
        );

        // And the tentative detour left no trace to pop: a longer buffer, truncated,
        // reproduces the shorter buffer's state exactly.
        const detour = await wrapper.move(cloneDeep(base), [getLoan, payLoan], A);
        expect(wrapper.toSave(detour)).to.be.undefined;
        const truncated = await wrapper.move(cloneDeep(base), [getLoan], A);
        expect(JSON.parse(JSON.stringify(truncated))).to.deep.equal(JSON.parse(JSON.stringify(shortened)));
    });

    /**
     * Scripted 3-player opening: plays committed turns until the starting player A has
     * sailed to the island with one container, starting an auction where B and C (the
     * next players in turn order) are the simultaneous bidders.
     */
    async function playToBidPhase(platform: Platform): Promise<{ A: number; B: number; C: number }> {
        const A = platform.saved.currentPlayers[0];
        const B = (A + 1) % 3;
        const C = (A + 2) % 3;

        // A buys from B's factory; B buys from A's factory (so B's warehouse store
        // holds a container A can later pick up); C just passes.
        await platform.send(
            [
                {
                    name: MoveName.BuyFromFactory,
                    data: { player: B, piece: platform.saved.players[B].containersOnFactoryStore[0].piece },
                    extraData: { price: 2 },
                },
                pass,
            ],
            A
        );
        await platform.send(
            [
                {
                    name: MoveName.BuyFromFactory,
                    data: { player: A, piece: platform.saved.players[A].containersOnFactoryStore[0].piece },
                    extraData: { price: 2 },
                },
                pass,
            ],
            B
        );
        await platform.send([pass], C);

        // A picks up a container from B's warehouse...
        await platform.send(
            [
                { name: MoveName.Sail, data: `playerHarbor${B}1` as ShipPosition },
                {
                    name: MoveName.BuyFromWarehouse,
                    data: { player: B, piece: platform.saved.players[B].containersOnWarehouseStore[0].piece },
                },
                pass,
            ],
            A
        );
        await platform.send([pass], B);
        await platform.send([pass], C);

        // ...and sails to the island, starting the auction
        await platform.send(
            [
                { name: MoveName.Sail, data: ShipPosition.OpenSea },
                { name: MoveName.Sail, data: ShipPosition.Island },
            ],
            A
        );

        expect(platform.saved.phase).to.equal(Phase.Bid);
        expect(platform.saved.currentPlayers).to.have.members([B, C]);

        return { A, B, C };
    }

    it('allows replacing sealed bids in each round without reopening the clock or exposing earlier bids', async () => {
        const platform = new Platform(3, 'wrapper-test-revisions');
        const { A, B, C } = await playToBidPhase(platform);
        const bid = (price: number, revision?: string): Move => ({
            name: MoveName.Bid,
            data: true,
            extraData: { price },
            ...(revision ? { revision } : {}),
        });
        await platform.send(bid(5), B);
        const key = bidRevision(platform.saved, B)!;
        const replacement = bid(3, key);
        expect(wrapper.canMoveOutOfTurn(platform.saved, replacement, B)).to.equal(true);
        expect(wrapper.canMoveOutOfTurn(platform.saved, replacement, A)).to.equal(false);
        expect(wrapper.canMoveOutOfTurn(platform.saved, [replacement, getLoan], B)).to.equal(false);
        await platform.send(replacement, B);
        expect(wrapper.isLiveUpdate(platform.saved)).to.equal(true);
        expect(platform.saved.currentPlayers).to.deep.equal([C]);
        expect(platform.saved.hiddenLog).to.have.length(1);
        expect(platform.saved.players[B].bid).to.equal(3);
        expect(wrapper.stripSecret(platform.saved, C).players[B].bid).not.to.equal(3);
        expect(wrapper.replay(platform.saved).players[B].bid).to.equal(3);
        await platform.send(bid(3), C);
        expect(wrapper.isLiveUpdate(platform.saved)).to.equal(false);
        await platform.send(bid(2), B);
        const extraKey = bidRevision(platform.saved, B)!;
        expect(extraKey).not.to.equal(key);
        expect(wrapper.canMoveOutOfTurn(platform.saved, replacement, B)).to.equal(false);
        await platform.send(bid(0, extraKey), B);
        expect(platform.saved.players[B].additionalBid).to.equal(0);
        expect(platform.saved.hiddenLog).to.have.length(3);
        expect(wrapper.replay(platform.saved).players[B].additionalBid).to.equal(0);
        await platform.send(bid(1), C);
        expect(platform.saved.phase).to.equal(Phase.AcceptDecline);
        expect(platform.saved.highestBidders).to.deep.equal([C]);
        expect(wrapper.canMoveOutOfTurn(platform.saved, bid(0, extraKey), B)).to.equal(false);
        let rejected = false;
        try {
            await platform.send(bid(0, extraKey), B);
        } catch {
            rejected = true;
        }
        expect(rejected).to.equal(true);
    });

    it('should play a 3-player auction with a bid tie and an additional-bid round', async () => {
        const platform = new Platform(3, 'wrapper-test-3p');
        const { A, B, C } = await playToBidPhase(platform);

        // Each bid is a single-move committed turn (bids live in the hidden log)
        const bidB = await platform.send([{ name: MoveName.Bid, data: true, extraData: { price: 3 } }], B);
        expect(bidB.saved).to.be.true;
        expect(platform.saved.phase).to.equal(Phase.Bid);
        expect(platform.saved.currentPlayers).to.deep.equal([C]);

        // C matches B's bid: tie → additional-bid round between the tied bidders
        const bidC = await platform.send([{ name: MoveName.Bid, data: true, extraData: { price: 3 } }], C);
        expect(bidC.saved).to.be.true;
        expect(platform.saved.phase).to.equal(Phase.Bid);
        expect(platform.saved.highestBidders).to.have.members([B, C]);
        expect(platform.saved.currentPlayers).to.have.members([B, C]);
        // The bids are still hidden: nothing was flushed to the visible log yet
        expect(platform.saved.hiddenLog).to.have.length(2);

        // Additional bids, again one committed turn each; B outbids C
        const addB = await platform.send([{ name: MoveName.Bid, data: true, extraData: { price: 2 } }], B);
        expect(addB.saved).to.be.true;
        expect(platform.saved.phase).to.equal(Phase.Bid);
        expect(platform.saved.currentPlayers).to.deep.equal([C]);

        const addC = await platform.send([{ name: MoveName.Bid, data: true, extraData: { price: 0 } }], C);
        expect(addC.saved).to.be.true;

        // The additional-bid round resolved the tie: the auctioneer decides, and the
        // hidden bid moves surfaced in the visible log
        expect(platform.saved.phase).to.equal(Phase.AcceptDecline);
        expect(platform.saved.currentPlayers).to.deep.equal([A]);
        expect(platform.saved.highestBidders).to.deep.equal([B]);
        expect(platform.saved.hiddenLog).to.have.length(0);

        const moneyA = platform.saved.players[A].money;
        const moneyB = platform.saved.players[B].money;
        const accept = await platform.send([{ name: MoveName.Accept, data: B }], A);
        expect(accept.saved).to.be.true;
        expect(platform.saved.phase).to.equal(Phase.Move);
        expect(platform.saved.players[B].containersOnIsland).to.have.length(1);
        expect(platform.saved.players[B].money).to.equal(moneyB - 5);
        expect(platform.saved.players[A].money).to.equal(moneyA + 10);
    });

    it('should reject a malformed buffer without leaking anything half-applied', async () => {
        const platform = new Platform();
        const A = platform.saved.currentPlayers[0];
        const before = JSON.parse(JSON.stringify(platform.saved));

        // A third loan is illegal (two loans per player at most): the buffer must be
        // rejected even though its first two moves are legal.
        let error: Error | null = null;
        try {
            await platform.send([getLoan, getLoan, getLoan], A);
        } catch (err) {
            error = err as Error;
        }
        expect(error, 'an illegal move mid-buffer must reject the whole buffer').to.not.be.null;

        // Nothing half-applied leaked into the platform's saved state...
        expect(JSON.parse(JSON.stringify(platform.saved))).to.deep.equal(before);

        // ...and a valid buffer from that same state still works
        const ok = await platform.send([getLoan, payLoan, pass], A);
        expect(ok.saved).to.be.true;
    });

    it('should reject a buffer that keeps playing past a turn boundary', async () => {
        // Degenerate case: the only other player is dropped, so the same player is up
        // again right after passing — [Pass, Pass] is a sequence of individually legal
        // moves that spans TWO turns. It must not commit both for one time increment.
        const platform = new Platform();
        const A = platform.saved.currentPlayers[0];
        const B = 1 - A;
        await platform.send(pass, A);
        await platform.send(pass, B);
        expect(platform.saved.round).to.equal(2);
        expect(platform.saved.currentPlayers).to.deep.equal([A]);
        platform.saved = await wrapper.dropPlayer(platform.saved, B);

        const before = JSON.parse(JSON.stringify(platform.saved));

        let error: Error | null = null;
        try {
            await platform.send([pass, pass], A);
        } catch (err) {
            error = err as Error;
        }
        expect(error).to.not.be.null;
        expect(error!.message).to.match(/turn boundary/);
        expect(JSON.parse(JSON.stringify(platform.saved))).to.deep.equal(before);

        // A buffer ending exactly on the turn boundary is still fine
        const ok = await platform.send([getLoan, pass], A);
        expect(ok.saved).to.be.true;
        expect(platform.saved.currentPlayers).to.deep.equal([A]);
    });

    it('should play a full auction with the right commit points and a never-shrinking log', async () => {
        const platform = new Platform();
        const A = platform.saved.currentPlayers[0];
        const B = 1 - A;

        const buyFromB: Move = {
            name: MoveName.BuyFromFactory,
            data: { player: B, piece: platform.saved.players[B].containersOnFactoryStore[0].piece },
            extraData: { price: 2 },
        };

        // A: buy a container from B's factory (tentative), then pass (commits)
        expect((await platform.send([buyFromB], A)).saved).to.be.false;
        expect((await platform.send([buyFromB, pass], A)).saved).to.be.true;

        // B: buy a container from A's factory into B's warehouse, then pass
        const buyFromA: Move = {
            name: MoveName.BuyFromFactory,
            data: { player: A, piece: platform.saved.players[A].containersOnFactoryStore[0].piece },
            extraData: { price: 2 },
        };
        expect((await platform.send([buyFromA, pass], B)).saved).to.be.true;

        // A: sail to B's harbor, buy from B's warehouse onto the ship, pass.
        // Growing buffer resent on every action, tentative until the pass.
        const sailToB: Move = {
            name: MoveName.Sail,
            data: `playerHarbor${B}1` as ShipPosition,
        };
        const buyWarehouse: Move = {
            name: MoveName.BuyFromWarehouse,
            data: { player: B, piece: platform.saved.players[B].containersOnWarehouseStore[0].piece },
        };
        expect((await platform.send([sailToB], A)).saved).to.be.false;
        expect((await platform.send([sailToB, buyWarehouse], A)).saved).to.be.false;
        expect((await platform.send([sailToB, buyWarehouse, pass], A)).saved).to.be.true;
        expect(platform.saved.players[A].ship.containers).to.have.length(1);

        // B: pass
        expect((await platform.send([pass], B)).saved).to.be.true;

        // A: sail back to the open sea (tentative), then to the island — which starts
        // the auction and commits immediately (the mover leaves currentPlayers; there
        // is nothing to undo for the bidders)
        const sailSea: Move = { name: MoveName.Sail, data: ShipPosition.OpenSea };
        expect((await platform.send([sailSea], A)).saved).to.be.false;
        const sailIsland = await platform.send([sailSea, { name: MoveName.Sail, data: ShipPosition.Island }], A);
        expect(sailIsland.saved).to.be.true;
        expect(platform.saved.phase).to.equal(Phase.Bid);
        expect(platform.saved.currentPlayers).to.deep.equal([B]);

        // B: bid — a single-move committed turn (bids live in the hidden log and were
        // never undoable)
        const bid = await platform.send([{ name: MoveName.Bid, data: true, extraData: { price: 3 } }], B);
        expect(bid.saved).to.be.true;
        expect(platform.saved.phase).to.equal(Phase.AcceptDecline);
        expect(platform.saved.currentPlayers).to.deep.equal([A]);

        // A (auctioneer): a loan during accept/decline is still undoable...
        const loanFirst = await platform.send([getLoan], A);
        expect(loanFirst.saved).to.be.false;
        expect(platform.saved.players[A].loans).to.have.length(0);

        // ...and accepting commits the whole turn
        const moneyBefore = platform.saved.players[A].money;
        const accept = await platform.send([getLoan, { name: MoveName.Accept, data: B }], A);
        expect(accept.saved).to.be.true;
        expect(platform.saved.phase).to.equal(Phase.Move);
        expect(platform.saved.players[B].containersOnIsland).to.have.length(1);
        // +10 for the loan, + twice the bid of 3 for the accepted auction
        expect(platform.saved.players[A].money).to.equal(moneyBefore + 10 + 6);
        // Control passed on: the accept itself can no longer be undone
        expect(platform.saved.currentPlayers).to.deep.equal([B]);
        expect(platform.saved.newTurn).to.be.true;

        const announced = wrapper.messages(platform.saved);
        expect(announced.messages).to.have.length(1);
        expect(announced.messages[0]).to.contain('bid of $3 and receives $6');
        expect(wrapper.messages(wrapper.replay(cloneDeep(announced.data))).messages).to.deep.equal([]);

        // The saved log never shrank across committed states
        for (let i = 1; i < platform.logLengths.length; i++) {
            expect(platform.logLengths[i]).to.be.at.least(platform.logLengths[i - 1]);
        }
    });

    it('should let the auctioneer decline as a committed turn', async () => {
        // Same script as above up to the auction, then decline instead of accept
        const platform = new Platform();
        const A = platform.saved.currentPlayers[0];
        const B = 1 - A;

        await platform.send(
            [
                {
                    name: MoveName.BuyFromFactory,
                    data: { player: B, piece: platform.saved.players[B].containersOnFactoryStore[0].piece },
                    extraData: { price: 2 },
                },
                pass,
            ],
            A
        );
        await platform.send(
            [
                {
                    name: MoveName.BuyFromFactory,
                    data: { player: A, piece: platform.saved.players[A].containersOnFactoryStore[0].piece },
                    extraData: { price: 2 },
                },
                pass,
            ],
            B
        );
        await platform.send(
            [
                { name: MoveName.Sail, data: `playerHarbor${B}1` as ShipPosition },
                {
                    name: MoveName.BuyFromWarehouse,
                    data: { player: B, piece: platform.saved.players[B].containersOnWarehouseStore[0].piece },
                },
                pass,
            ],
            A
        );
        await platform.send([pass], B);
        await platform.send(
            [
                { name: MoveName.Sail, data: ShipPosition.OpenSea },
                { name: MoveName.Sail, data: ShipPosition.Island },
            ],
            A
        );
        await platform.send([{ name: MoveName.Bid, data: true, extraData: { price: 3 } }], B);

        const moneyBefore = platform.saved.players[A].money;
        const decline = await platform.send([{ name: MoveName.Decline, data: true }], A);
        expect(decline.saved).to.be.true;
        expect(platform.saved.phase).to.equal(Phase.Move);
        // Declining: A pays the highest bid and keeps the containers on their island
        expect(platform.saved.players[A].money).to.equal(moneyBefore - 3);
        expect(platform.saved.players[A].containersOnIsland).to.have.length(1);
        expect(platform.saved.currentPlayers).to.deep.equal([B]);
    });

    it('should replay a state saved mid-bid-phase without dropping hidden log moves', async () => {
        const platform = new Platform(3, 'wrapper-test-replay');
        const { B, C } = await playToBidPhase(platform);

        // One bid placed, plus a bid-phase loan: both live in the hidden log of the
        // saved state (they are only flushed once the accept/decline phase starts)
        await platform.send([{ name: MoveName.Bid, data: true, extraData: { price: 3 } }], B);
        await platform.send([getLoan], C);
        expect(platform.saved.hiddenLog).to.have.length(2);
        expect(platform.saved.phase).to.equal(Phase.Bid);

        // An admin full-replay of that save must reproduce it exactly, hidden bids included
        const replayed = wrapper.replay(cloneDeep(platform.saved));
        expect(JSON.parse(JSON.stringify(replayed))).to.deep.equal(JSON.parse(JSON.stringify(platform.saved)));
        expect(replayed.players[B].bid).to.equal(3);
        expect(replayed.players[C].loans).to.have.length(1);
    });

    it('should always produce committed states from moveAI', async () => {
        let G = setup(2, {}, 'wrapper-test-ai');
        G.players.forEach((player, i) => {
            player.name = `AI ${i}`;
            player.isAI = true;
        });

        for (let turn = 0; turn < 25 && !wrapper.ended(G) && G.currentPlayers.length > 0; turn++) {
            const logLengthBefore = wrapper.logLength(G);
            G = wrapper.moveAI(G, G.currentPlayers[0]);

            expect(wrapper.toSave(G), `moveAI result of turn ${turn} must be saveable`).to.not.be.undefined;
            expect(wrapper.logLength(G)).to.be.at.least(logLengthBefore);
        }
    });

    it('should always produce committed states from later dropPlayer calls', async () => {
        const G = setup(3, {}, 'wrapper-test-drop');
        while (G.round === 1) atomicMove(G, pass, G.currentPlayers[0]);
        const dropped = G.currentPlayers[0];

        const result = await wrapper.dropPlayer(G, dropped);

        expect(wrapper.toSave(result)).to.not.be.undefined;
        expect(result.players[dropped].isDropped).to.be.true;
        expect(result.currentPlayers).to.not.include(dropped);
        // The drop played the pending turn through the regular path: the next player
        // got their upkeep (actions, available moves) and can actually play
        expect(result.players[result.currentPlayers[0]].availableMoves).to.not.be.null;
        expect(result.players[result.currentPlayers[0]].actions).to.equal(2);
        expect(wrapper.cancelled(result)).to.be.false;
        expect(wrapper.ended(result)).to.be.false;
        expect(JSON.parse(JSON.stringify(wrapper.replay(result)))).to.deep.equal(JSON.parse(JSON.stringify(result)));
    });

    it('should only auto-play the dropped bidder and keep the other bidders current', async () => {
        const platform = new Platform(3, 'wrapper-test-drop-bid');
        const { A, B, C } = await playToBidPhase(platform);

        // Both B and C are deciding on their bids; dropping C must auto-play only C's
        // pending bid and leave B's turn untouched
        platform.saved = await wrapper.dropPlayer(platform.saved, C);
        expect(wrapper.toSave(platform.saved)).to.not.be.undefined;
        expect(platform.saved.phase).to.equal(Phase.Bid);
        expect(platform.saved.currentPlayers).to.deep.equal([B]);
        expect(platform.saved.players[B].availableMoves).to.not.be.null;

        // B's bid then resolves the auction normally alongside the dropped bot's bid
        const cBid = platform.saved.players[C].bid;
        const bid = await platform.send([{ name: MoveName.Bid, data: true, extraData: { price: cBid + 2 } }], B);
        expect(bid.saved).to.be.true;
        expect(platform.saved.phase).to.equal(Phase.AcceptDecline);
        expect(platform.saved.currentPlayers).to.deep.equal([A]);
        expect(platform.saved.highestBidders).to.deep.equal([B]);
        expect(JSON.parse(JSON.stringify(wrapper.replay(platform.saved)))).to.deep.equal(
            JSON.parse(JSON.stringify(platform.saved))
        );
    });

    it('should not advance the turn when dropping a player who is not up', async () => {
        const platform = new Platform(3, 'wrapper-test-drop-idle');
        const { A, B, C } = await playToBidPhase(platform);

        // B has already bid; C is still deciding
        await platform.send([{ name: MoveName.Bid, data: true, extraData: { price: 3 } }], B);
        expect(platform.saved.currentPlayers).to.deep.equal([C]);

        // Dropping B (not a current player) must not touch C's pending turn
        platform.saved = await wrapper.dropPlayer(platform.saved, B);
        expect(platform.saved.currentPlayers).to.deep.equal([C]);
        expect(platform.saved.players[C].availableMoves).to.not.be.null;

        // Dropped players are replaced by the bot and remain eligible bidders, so B's higher bid wins
        await platform.send([{ name: MoveName.Bid, data: true, extraData: { price: 2 } }], C);
        expect(platform.saved.phase).to.equal(Phase.AcceptDecline);
        expect(platform.saved.highestBidders).to.deep.equal([B]);
        expect(platform.saved.currentPlayers).to.deep.equal([A]);
        expect(JSON.parse(JSON.stringify(wrapper.replay(platform.saved)))).to.deep.equal(
            JSON.parse(JSON.stringify(platform.saved))
        );
    });

    it('should automatically play bot turns for dropped players on subsequent turns and replay cleanly', async () => {
        const platform = new Platform(3, 'wrapper-test-drop-bot-takeover');
        while (platform.saved.round === 1) {
            await platform.send([pass], platform.saved.currentPlayers[0]);
        }

        const first = platform.saved.currentPlayers[0];
        const dropped = (first + 1) % 3;
        const third = (first + 2) % 3;

        // Drop the player who is up NEXT (not currently acting)
        platform.saved = await wrapper.dropPlayer(platform.saved, dropped);
        expect(platform.saved.currentPlayers).to.deep.equal([first]);

        // When `first` finishes their turn, `dropped` should be played automatically by the bot
        // (taking real moves, not just skipped) and control should land on `third`
        const logBefore = platform.saved.log.length;
        await platform.send([pass], first);
        expect(platform.saved.currentPlayers).to.deep.equal([third]);
        const droppedMoves = platform.saved.log
            .slice(logBefore)
            .filter((entry) => entry.type === 'move' && entry.player === dropped);
        expect(droppedMoves.length).to.be.greaterThan(0);
        expect(JSON.parse(JSON.stringify(wrapper.replay(platform.saved)))).to.deep.equal(
            JSON.parse(JSON.stringify(platform.saved))
        );
    });

    describe('early-drop cancellation', () => {
        const json = (value: unknown) => JSON.parse(JSON.stringify(value));

        it('cancels immediately on a setup/round-1 drop and is idempotent', async () => {
            const initial = setup(3, {}, 'early-drop-setup');
            const dropped = initial.currentPlayers[0];
            const logBefore = json(initial.log);
            expect(wrapper.round(initial)).to.equal(1);
            expect(wrapper.cancelled(initial)).to.be.false;
            expect(wrapper.ended(initial)).to.be.false;

            const result = await wrapper.dropPlayer(initial, dropped);
            expect(result.players[dropped].isDropped).to.be.true;
            expect(result.cancelled).to.be.true;
            expect(wrapper.cancelled(result)).to.be.true;
            expect(wrapper.ended(result)).to.be.true;
            expect(wrapper.currentPlayer(result)).to.deep.equal([]);
            expect(result.players.every((player) => player.availableMoves === null)).to.be.true;
            expect(wrapper.toSave(result)).to.equal(result);
            expect(json(result.log.slice(0, -1))).to.deep.equal(logBefore);
            expect(result.log).to.have.length(logBefore.length + 1);

            const snapshot = json(result);
            expect(json(await wrapper.dropPlayer(result, dropped))).to.deep.equal(snapshot);
            const other = result.players.find((player) => !player.isDropped)!.id;
            expect(json(await wrapper.dropPlayer(result, other))).to.deep.equal(snapshot);
        });

        it('preserves cancellation and the dropped seat through JSON replay', async () => {
            const initial = setup(3, {}, 'early-drop-replay');
            initial.players.forEach((player) => (player.name = `Player ${player.id}`));
            const dropped = initial.players.find(
                (player) => !player.isDropped && player.id !== initial.currentPlayers[0]
            )!.id;
            const before = json(initial);
            const result = await wrapper.dropPlayer(initial, dropped);
            const replayed = wrapper.replay(json(result));

            expect(json(replayed)).to.deep.equal(json(result));
            expect(wrapper.cancelled(replayed)).to.be.true;
            expect(wrapper.ended(replayed)).to.be.true;
            expect(wrapper.currentPlayer(replayed)).to.deep.equal([]);
            expect(replayed.players[dropped].isDropped).to.be.true;
            expect(wrapper.achievements(replayed)).to.deep.equal([]);

            const beforeDrop = wrapper.replay(result, { to: result.log.length - 1 });
            expect(wrapper.cancelled(beforeDrop)).to.be.false;
            expect(wrapper.ended(beforeDrop)).to.be.false;
            expect(beforeDrop.players[dropped].isDropped).to.be.false;
            expect(beforeDrop.currentPlayers).to.deep.equal(before.currentPlayers);
            expect(json(beforeDrop)).to.deep.equal(before);
        });

        it('cancels after legal round-1 moves without advancing the turn', async () => {
            const platform = new Platform(3, 'early-drop-mid-round');
            const first = platform.saved.currentPlayers[0];
            await platform.send(pass, first);
            expect(platform.saved.round).to.equal(1);
            const before = json(platform.saved);
            const dropped = platform.saved.currentPlayers[0];

            const result = await wrapper.dropPlayer(platform.saved, dropped);
            expect(result.players[dropped].isDropped).to.be.true;
            expect(result.players[dropped].lastMove).to.deep.equal(before.players[dropped].lastMove);
            expect(result.log).to.have.length(before.log.length + 1);
            expect(wrapper.cancelled(result)).to.be.true;
            expect(wrapper.ended(result)).to.be.true;
            expect(wrapper.currentPlayer(result)).to.deep.equal([]);
            expect(json(wrapper.replay(result))).to.deep.equal(json(result));
        });

        it('keeps later drops continuing and cleanly ends when no active players remain', async () => {
            let state = setup(3, {}, 'late-drop-all');
            while (state.round === 1) atomicMove(state, pass, state.currentPlayers[0]);
            state = await wrapper.dropPlayer(state, state.currentPlayers[0]);
            expect(wrapper.ended(state)).to.be.false;
            expect(wrapper.cancelled(state)).to.be.false;
            expect(wrapper.currentPlayer(state)).to.have.length(1);

            const next = state.currentPlayers[0];
            state = await wrapper.dropPlayer(state, next);
            expect(wrapper.ended(state)).to.be.false;
            expect(wrapper.currentPlayer(state)).to.have.length(1);

            const last = state.currentPlayers[0];
            state = await wrapper.dropPlayer(state, last);
            expect(state.players.every((player) => player.isDropped)).to.be.true;
            expect(wrapper.ended(state)).to.be.true;
            expect(wrapper.cancelled(state)).to.be.false;
            expect(wrapper.currentPlayer(state)).to.deep.equal([]);
            expect(state.phase).to.equal(Phase.GameEnd);
            expect(json(wrapper.replay(state))).to.deep.equal(json(state));
        });

        it('disables every analysis entry point on cancelled games', async () => {
            const state = await wrapper.dropPlayer(setup(3, {}, 'early-drop-analysis'), 0);
            expect(wrapper.canLaunchAnalysisMode(state)).to.be.false;
            expect(() => wrapper.createAnalysis(state, { to: 0, sourceEnded: true })).to.throw(
                'Analysis is disabled for cancelled games'
            );
            expect(() => wrapper.createAnalysisScenario(state, { seed: 'analysis' })).to.throw(
                'Analysis is disabled for cancelled games'
            );
            expect(() => wrapper.analysisView(state, { player: 0 })).to.throw(
                'Analysis is disabled for cancelled games'
            );
        });
    });
});

describe('saved analyses', () => {
    it('reconstructs historical cash rather than final scores', () => {
        const source = setup(3, {}, 'analysis-cash');
        source.players[0].money = 999;
        const copy = wrapper.createAnalysis(source, { to: 0, sourceEnded: true });
        expect(copy.players.map((p) => p.money)).to.deep.equal([20, 20, 20]);
        expect(source.players[0].money).to.equal(999);
        const view = wrapper.analysisView(copy, { player: 0 });
        expect(view.state.players[1].money).to.equal(20);
        expect(view.state.players[1].pointCard).not.to.equal(null);
    });
    it('can continue a historical position using each current player and the real costs', async () => {
        let copy = wrapper.createAnalysis(setup(3, {}, 'analysis-turns'), { to: 0, sourceEnded: true });
        const actor = copy.currentPlayers[0];
        copy = await wrapper.move(copy, pass, actor);
        expect(copy.currentPlayers[0]).not.to.equal(actor);
        const next = copy.currentPlayers[0];
        copy = await wrapper.move(copy, pass, next);
        expect(copy.currentPlayers[0]).not.to.equal(next);
    });
});
