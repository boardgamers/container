import { expect } from 'chai';
import { cloneDeep } from 'lodash';
import seedrandom from 'seedrandom';
import * as wrapper from '../wrapper';
import { move, setup, stripSecret } from './engine';
import { GameState, Phase, ShipPosition } from './gamestate';
import { GameEventName } from './log';
import { Move, MoveName } from './move';

const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const pass: Move = { name: MoveName.Pass, data: true };
const loan: Move = { name: MoveName.GetLoan, data: true };
const bid = (price: number): Move => ({ name: MoveName.Bid, data: true, extraData: { price } });

function initial(players = 3, offshoreIsland = false): GameState {
    const G = setup(players, { offshoreIsland }, 'async-undo');
    G.players.forEach((p) => (p.name = `Seat ${p.id}`));
    return json(G);
}

function action(G: GameState, name: MoveName): Move {
    const data = G.players[G.currentPlayers[0]].availableMoves![name]![0];
    switch (name) {
        case MoveName.Produce:
            return {
                name,
                data,
                extraData: { piece: G.containersLeft.find((c) => c.color === data)!, price: 2 },
            } as Move;
        case MoveName.BuyFactory:
            return { name, data, extraData: G.factoriesLeft.find((f) => f.color === data)! } as Move;
        case MoveName.BuyWarehouse:
            return { name, data: true, extraData: G.warehousesLeft[0] };
        case MoveName.BuyFromFactory:
        case MoveName.ArrangeFactory:
        case MoveName.ArrangeWarehouse:
            return { name, data, extraData: { price: 3 } } as Move;
        default:
            return { name, data } as Move;
    }
}

async function turn(G: GameState, actions: Move[] = [pass]): Promise<GameState> {
    return json(await wrapper.move(cloneDeep(G), actions, G.currentPlayers[0]));
}

function allowed(before: GameState, after: GameState) {
    const copies = json([before, after]);
    expect(wrapper.canUndoMove(before, after, before.currentPlayers[0])).to.equal(true);
    expect(json(wrapper.replay(after, { to: wrapper.logLength(before) }))).to.deep.equal(before);
    expect(json([before, after]), 'eligibility is read-only').to.deep.equal(copies);
}

// A legal public cargo route ending just before sailing to the island.
async function loadedShip() {
    let G = initial();
    const A = G.currentPlayers[0];
    const B = (A + 1) % 3;
    G = await turn(G, [
        {
            name: MoveName.BuyFromFactory,
            data: { player: B, piece: G.players[B].containersOnFactoryStore[0].piece },
            extraData: { price: 2 },
        },
        pass,
    ]);
    G = await turn(G, [
        {
            name: MoveName.BuyFromFactory,
            data: { player: A, piece: G.players[A].containersOnFactoryStore[0].piece },
            extraData: { price: 2 },
        },
        pass,
    ]);
    G = await turn(G);
    const before = G;
    G = await turn(G, [
        { name: MoveName.Sail, data: `playerHarbor${B}1` as ShipPosition },
        {
            name: MoveName.BuyFromWarehouse,
            data: { player: B, piece: G.players[B].containersOnWarehouseStore[0].piece },
        },
        pass,
    ]);
    allowed(before, G);
    G = await turn(await turn(G));
    return G;
}

async function auction() {
    const before = await loadedShip();
    const after = await turn(before, [
        { name: MoveName.Sail, data: ShipPosition.OpenSea },
        { name: MoveName.Sail, data: ShipPosition.Island },
    ]);
    expect(after.phase).to.equal(Phase.Bid);
    expect(wrapper.canUndoMove(before, after, before.currentPlayers[0])).to.equal(false);
    return after;
}

describe('BGS multiplayer async handoff undo', () => {
    for (const players of [2, 3, 4, 5]) {
        for (const offshore of [false, true]) {
            it(`allows replay-exact public passes for ${players} seats, offshore=${offshore}`, async () => {
                let before = initial(players, offshore);
                for (let i = 0; i < players * 2; i++) {
                    const after = await turn(before);
                    allowed(before, after);
                    before = after;
                }
            });
        }
    }

    for (const name of [
        MoveName.Produce,
        MoveName.BuyFactory,
        MoveName.BuyWarehouse,
        MoveName.BuyFromFactory,
        MoveName.Sail,
        MoveName.ArrangeFactory,
    ]) {
        it(`allows a public ${name} + pass turn and restores the entire turn`, async () => {
            const before = initial();
            allowed(before, await turn(before, [action(before, name), pass]));
        });
    }

    it('allows warehouse repricing, ship cargo purchase, and deterministic interest', async () => {
        let before = initial();
        const A = before.currentPlayers[0];
        before = await turn(before, [action(before, MoveName.BuyFromFactory), loan, pass]);
        before = await turn(before);
        const after = await turn(before); // A pays known, deterministic interest.
        allowed(before, after);
        expect(after.currentPlayers).to.deep.equal([A]);
        allowed(after, await turn(after, [action(after, MoveName.ArrangeWarehouse), pass]));
        await loadedShip();
    });

    it('blocks opening a sealed auction even though both hidden logs are empty', async () => {
        const G = await auction();
        expect(G.hiddenLog).to.have.length(0);
    });

    it('blocks simultaneous bids, a sole remaining bidder, and the initial bid reveal', async () => {
        const opening = await auction();
        const [B, C] = opening.currentPlayers;
        const first = await turn(opening, [bid(2)]);
        expect(first.hiddenLog).to.have.length(1);
        expect(first.log).to.deep.equal(opening.log);
        expect(wrapper.canUndoMove(opening, first, B)).to.equal(false);
        expect(first.currentPlayers).to.deep.equal([C]);
        const reveal = await turn(first, [bid(3)]);
        expect(reveal.hiddenLog).to.have.length(0);
        expect(reveal.log.length).to.be.greaterThan(first.log.length);
        expect(reveal.players[B].showBid).to.equal(true);
        expect(wrapper.canUndoMove(first, reveal, C)).to.equal(false);
        const accepted = await turn(reveal, [{ name: MoveName.Accept, data: C }]);
        expect(wrapper.canUndoMove(reveal, accepted, reveal.currentPlayers[0])).to.equal(false);
        const declined = await turn(reveal, [{ name: MoveName.Decline, data: true }]);
        expect(wrapper.canUndoMove(reveal, declined, reveal.currentPlayers[0])).to.equal(false);
    });

    it('blocks the additional-bid round and its reveal, including a sole final bidder', async () => {
        const opening = await auction();
        const [B, C] = opening.currentPlayers;
        const first = await turn(opening, [bid(2)]);
        const tied = await turn(first, [bid(2)]);
        expect(tied.phase).to.equal(Phase.Bid);
        expect(tied.highestBidders).to.have.length(2);
        expect(wrapper.canUndoMove(first, tied, C)).to.equal(false);
        const additional = await turn(tied, [bid(1)]);
        expect(wrapper.canUndoMove(tied, additional, B)).to.equal(false);
        expect(additional.currentPlayers).to.deep.equal([C]);
        const reveal = await turn(additional, [bid(0)]);
        expect(reveal.hiddenLog).to.have.length(0);
        expect(reveal.players[B].showAdditionalBid).to.equal(true);
        expect(wrapper.canUndoMove(additional, reveal, C)).to.equal(false);
    });

    it('blocks hidden logs on either side independently of phase or visible log growth', async () => {
        const before = initial();
        const after = await turn(before);
        const entry = after.log[after.log.length - 1];
        expect(wrapper.canUndoMove({ ...before, hiddenLog: [entry] }, after, before.currentPlayers[0])).to.equal(false);
        expect(wrapper.canUndoMove(before, { ...after, hiddenLog: [entry] }, before.currentPlayers[0])).to.equal(false);
    });

    it('blocks seeded classic upkeep seizures even though exact replay is possible', async () => {
        let G = initial();
        const debtor = G.currentPlayers[0];
        G = await turn(G, [loan, loan, pass]);
        for (let i = 0; i < 80; i++) {
            const before = G;
            G = await turn(G);
            const events = G.log.slice(before.log.length);
            if (events.some((e) => e.type === 'event' && e.event.name === GameEventName.Upkeep)) {
                expect(G.currentPlayers).to.deep.equal([debtor]);
                expect(json(wrapper.replay(G, { to: before.log.length }))).to.deep.equal(before);
                expect(wrapper.canUndoMove(before, G, before.currentPlayers[0])).to.equal(false);
                return;
            }
        }
        throw new Error('Expected legal debt exhaustion and a classic random seizure');
    });

    it('blocks every dropped seat and dropped-state change, not only the requester', async () => {
        const before = initial();
        const after = await turn(before);
        for (const seat of before.players.map((p) => p.id)) {
            for (const sides of [
                [true, false],
                [false, true],
                [true, true],
            ]) {
                const [a, b] = cloneDeep([before, after]);
                a.players[seat].isDropped = sides[0];
                b.players[seat].isDropped = sides[1];
                expect(wrapper.canUndoMove(a, b, before.currentPlayers[0])).to.equal(false);
            }
        }
    });

    it('blocks another player action, including a bot action after the handoff', async () => {
        const before = initial();
        const after = await turn(before);
        const opponent = await turn(after);
        expect(wrapper.canUndoMove(before, opponent, before.currentPlayers[0])).to.equal(false);
        const random = Math.random;
        Math.random = seedrandom('undo-opponent');
        try {
            const bot = wrapper.moveAI(cloneDeep(after), after.currentPlayers[0]);
            expect(wrapper.canUndoMove(before, bot, before.currentPlayers[0])).to.equal(false);
        } finally {
            Math.random = random;
        }
    });

    it('blocks same-actor continuation, simultaneous states, and no log growth', async () => {
        const before = initial();
        const actor = before.currentPlayers[0];
        const mid = move(cloneDeep(before), action(before, MoveName.BuyFactory), actor);
        expect(wrapper.canUndoMove(before, mid, actor)).to.equal(false);
        const after = await turn(before);
        expect(wrapper.canUndoMove({ ...before, currentPlayers: [actor, (actor + 1) % 3] }, after, actor)).to.equal(
            false
        );
        expect(wrapper.canUndoMove(before, { ...after, currentPlayers: [1, 2] }, actor)).to.equal(false);
        expect(wrapper.canUndoMove(before, { ...after, log: before.log }, actor)).to.equal(false);
        expect(wrapper.canUndoMove(before, before, actor)).to.equal(false);
    });

    it('rejects invalid seats, missing/stripped states, and mismatched player counts', async () => {
        const before = initial();
        const after = await turn(before);
        const actor = before.currentPlayers[0];
        for (const seat of [-1, 3, 0.5, NaN, Infinity, undefined, '0'])
            expect(wrapper.canUndoMove(before, after, seat as number)).to.equal(false);
        for (const invalid of [
            undefined,
            null,
            {},
            { ...before, players: [] },
            stripSecret(before),
            stripSecret(before, actor),
        ]) {
            expect(wrapper.canUndoMove(invalid as GameState, after, actor)).to.equal(false);
            expect(wrapper.canUndoMove(before, invalid as GameState, actor)).to.equal(false);
        }
        expect(wrapper.canUndoMove(before, stripSecret(after, actor), actor)).to.equal(false);
        expect(wrapper.canUndoMove(before, { ...after, players: after.players.slice(1) }, actor)).to.equal(false);
    });

    it('fails closed on secret changes, corrupted history, and non-replayable before/after states', async () => {
        const before = initial();
        const after = await turn(before);
        const actor = before.currentPlayers[0];
        const mutations: ((G: GameState) => void)[] = [
            (G) => {
                G.seed = 'different';
            },
            (G) => {
                G.players[0].money++;
            },
            (G) => {
                G.players[0].pointCard = cloneDeep(G.players[1].pointCard);
            },
            (G) => {
                G.players[0].showBid = true;
            },
            (G) => {
                G.players[0].showAdditionalBid = true;
            },
            (G) => {
                G.log[0] = G.log[G.log.length - 1];
            },
            (G) => {
                G.round++;
            },
            (G) => {
                G.newTurn = false;
            },
            (G) => {
                G.phase = Phase.GameEnd;
                G.currentPlayers = [];
            },
        ];
        for (const mutate of mutations) {
            const badAfter = cloneDeep(after);
            mutate(badAfter);
            expect(wrapper.canUndoMove(before, badAfter, actor)).to.equal(false);
        }
        const nonReplayable = cloneDeep(before);
        nonReplayable.players[0].money++;
        expect(wrapper.canUndoMove(nonReplayable, await turn(nonReplayable), actor)).to.equal(false);
    });

    it('blocks a legal game-ending transition and any finished input', () => {
        let G = initial();
        const random = Math.random;
        Math.random = seedrandom('undo-end');
        try {
            for (let i = 0; i < 3000; i++) {
                const before = json(G);
                const actor = G.currentPlayers[0];
                G = wrapper.moveAI(cloneDeep(G), actor);
                if (wrapper.ended(G)) {
                    expect(wrapper.canUndoMove(before, G, actor)).to.equal(false);
                    expect(wrapper.canUndoMove(G, before, actor)).to.equal(false);
                    return;
                }
            }
            throw new Error('Expected game end');
        } finally {
            Math.random = random;
        }
    });

    it('blocks offshore bank auctions and bank decisions conservatively', async () => {
        const before = initial(3, true);
        const call = before.players[before.currentPlayers[0]].availableMoves!.callBank![0];
        const called = await turn(before, [
            {
                name: MoveName.CallBank,
                data: call,
                extraData:
                    call.type === 'containers'
                        ? { cash: 1 }
                        : {
                              containers: [
                                  before.players[before.currentPlayers[0]].containersOnFactoryStore[0].piece.id,
                              ],
                          },
            },
            pass,
        ]);
        expect(wrapper.canUndoMove(before, called, before.currentPlayers[0])).to.equal(false);
        const next = await turn(called);
        expect(wrapper.canUndoMove(called, next, called.currentPlayers[0])).to.equal(false);
        expect(wrapper.canUndoMove(before, { ...next, phase: Phase.BankDecision }, before.currentPlayers[0])).to.equal(
            false
        );
    });
});
