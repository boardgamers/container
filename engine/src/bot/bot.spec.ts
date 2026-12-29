import { expect } from 'chai';
import { cloneDeep } from 'lodash';
import seedrandom from 'seedrandom';
import * as wrapper from '../../wrapper';
import { availableMoves } from '../available-moves';
import pointCards from '../cards';
import { ended, legacyMoveAI, move, setup } from '../engine';
import { ContainerColor, GameState, Phase, ShipPosition } from '../gamestate';
import { MoveName } from '../move';
import {
    BALANCED_PARAMS,
    buildGameContextIR,
    chooseBotMove,
    computeOptimalBid,
    evaluateAcceptDecline,
    formatIRSummary,
    marginalIslandValue,
    playBotTurn,
    reconstructPublicCash,
    scoreIsland,
} from './index';

describe('Container bot & IR', function () {
    this.timeout(30000);

    describe('scoreIsland & marginalIslandValue', () => {
        // pointCards[0]: White=10, Orange=5/10*, Tan=6, Brown=4, Black=2
        const card = pointCards[0];

        it('cancels the single most-frequent color and scores the rest', () => {
            const res = scoreIsland(
                {
                    [ContainerColor.White]: 3,
                    [ContainerColor.Orange]: 1,
                    [ContainerColor.Tan]: 2,
                    [ContainerColor.Brown]: 0,
                    [ContainerColor.Black]: 0,
                },
                card
            );
            // White (3) is cancelled; Orange (1*5) + Tan (2*6) = 17
            expect(res.cancelledColor).to.equal(ContainerColor.White);
            expect(res.hasAllFive).to.equal(false);
            expect(res.score).to.equal(17);
        });

        it('breaks plurality ties by cancelling the 5/10* special color first, then lowest baseValue', () => {
            // Tie between White (10) and Orange (5/10*): Orange MUST be cancelled first!
            const tieSpecial = scoreIsland(
                {
                    [ContainerColor.White]: 2,
                    [ContainerColor.Orange]: 2,
                    [ContainerColor.Tan]: 1,
                    [ContainerColor.Brown]: 0,
                    [ContainerColor.Black]: 0,
                },
                card
            );
            expect(tieSpecial.cancelledColor).to.equal(ContainerColor.Orange);
            expect(tieSpecial.score).to.equal(2 * 10 + 1 * 6);

            // Tie between White (10) and Tan (6) (no Orange tied): Tan (lower baseValue) is cancelled!
            const tieLow = scoreIsland(
                {
                    [ContainerColor.White]: 2,
                    [ContainerColor.Orange]: 1,
                    [ContainerColor.Tan]: 2,
                    [ContainerColor.Brown]: 0,
                    [ContainerColor.Black]: 0,
                },
                card
            );
            expect(tieLow.cancelledColor).to.equal(ContainerColor.Tan);
            expect(tieLow.score).to.equal(2 * 10 + 1 * 5);
        });

        it('applies the all-5-colors specialValue bonus (5 -> 10) and detects negative plurality traps', () => {
            const base = {
                [ContainerColor.White]: 2,
                [ContainerColor.Orange]: 3,
                [ContainerColor.Tan]: 1,
                [ContainerColor.Brown]: 1,
                [ContainerColor.Black]: 0,
            };
            // Adding the 5th color (Black=2) flips Orange from 5->10, EXCEPT Orange (3) is cancelled!
            // Try with Black=4 (cancelled), Orange=3 (not cancelled!), missing Tan:
            const almostSet = {
                [ContainerColor.White]: 2,
                [ContainerColor.Orange]: 3,
                [ContainerColor.Tan]: 0,
                [ContainerColor.Brown]: 1,
                [ContainerColor.Black]: 4,
            };
            // Before Tan: Black(4) cancelled -> 2*10 + 3*5 + 1*4 = 39
            // After Tan: all 5 present -> Black(4) cancelled -> 2*10 + 3*10 + 1*6 + 1*4 = 60 (+21 marginal!)
            expect(marginalIslandValue(almostSet, [ContainerColor.Tan], card)).to.equal(21);

            // Plurality collapse trap: White=2, Black=2 (Black cancelled -> White scores 20).
            // Adding 1 White makes White=3 (White cancelled -> Black scores 4!). Delta = 4 - 20 = -16!
            const trap = {
                [ContainerColor.White]: 2,
                [ContainerColor.Orange]: 0,
                [ContainerColor.Tan]: 0,
                [ContainerColor.Brown]: 0,
                [ContainerColor.Black]: 2,
            };
            expect(marginalIslandValue(trap, [ContainerColor.White], card)).to.equal(-16);
            expect(base[ContainerColor.Black]).to.equal(0);
        });
    });

    describe('public cash tracking & strict hidden-information invariance', () => {
        it('reconstructs public cash with $0 error across a full Classic bot game', () => {
            let G = setup(4, {}, 'ir-cash-parity');
            for (let i = 0; i < G.players.length; i++) G.players[i].name = `P${i}`;

            let turns = 0;
            while (!ended(G) && turns < 300) {
                const seat = G.currentPlayers[0];
                if (G.phase !== Phase.Bid) {
                    const pubCash = reconstructPublicCash(G, seat);
                    for (let p = 0; p < G.players.length; p++) {
                        expect(pubCash[p], `turn ${turns} P${p} publicCash`).to.equal(G.players[p].money);
                    }
                }
                G = wrapper.moveAI(G, seat);
                turns++;
            }
            expect(ended(G)).to.equal(true);
        });

        it('is strictly invariant to opponents hidden pointCards, raw money, sealed bids, hiddenLog, and seed', () => {
            // Advance a 4-player game to mid-game Move phase and also capture a Bid phase state.
            let G = setup(4, {}, 'ir-invariance-test');
            for (let i = 0; i < G.players.length; i++) G.players[i].name = `P${i}`;

            let moveState: GameState | null = null;
            let bidState: GameState | null = null;
            let acceptState: GameState | null = null;

            for (let t = 0; t < 120 && !ended(G); t++) {
                if (!moveState && t >= 15 && G.phase === Phase.Move) moveState = cloneDeep(G);
                if (!bidState && G.phase === Phase.Bid) bidState = cloneDeep(G);
                if (!acceptState && G.phase === Phase.AcceptDecline) acceptState = cloneDeep(G);
                if (moveState && bidState && acceptState) break;
                G = wrapper.moveAI(G, G.currentPlayers[0]);
            }

            expect(moveState).to.not.equal(null);
            expect(bidState).to.not.equal(null);
            expect(acceptState).to.not.equal(null);

            for (const base of [moveState!, bidState!, acceptState!]) {
                const viewer = base.currentPlayers[0];
                const mutated = cloneDeep(base);
                mutated.seed = 'totally-different-secret-seed';
                mutated.hiddenLog = [
                    {
                        type: 'move',
                        player: (viewer + 1) % 4,
                        move: { name: MoveName.Bid, data: true, extraData: { price: 9 } },
                        simple: 'secret',
                        pretty: 'secret',
                    },
                ];
                for (let p = 0; p < mutated.players.length; p++) {
                    if (p === viewer) continue;
                    // Scramble opponent secret fields without changing public observables!
                    mutated.players[p].pointCard = pointCards[(p + 3) % pointCards.length];
                    mutated.players[p].money = 999;
                    if (!mutated.players[p].showBid) mutated.players[p].bid = 77;
                    if (!mutated.players[p].showAdditionalBid) mutated.players[p].additionalBid = 55;
                }

                const ir1 = buildGameContextIR(base, viewer);
                const ir2 = buildGameContextIR(mutated, viewer);
                expect(ir2).to.deep.equal(ir1);
                expect(formatIRSummary(ir2)).to.equal(formatIRSummary(ir1));

                const dec1 = chooseBotMove(base, viewer, move, BALANCED_PARAMS);
                const dec2 = chooseBotMove(mutated, viewer, move, BALANCED_PARAMS);
                expect(dec2.move).to.deep.equal(dec1.move);
                expect(dec2.plan).to.deep.equal(dec1.plan);
                expect(dec2.score).to.equal(dec1.score);
            }
        });
    });

    describe('tactical regressions', () => {
        it('bids $0 on a plurality-collapse trap cargo with negative marginal value', () => {
            const G = setup(3, {}, 'tactic-trap');
            // P0 is auctioneer with 1 White container; P1 has card[0] (White=10, Black=2)
            // and island [White x2, Black x2]. Winning 1 White drops P1's island score by -16!
            G.phase = Phase.Bid;
            G.auctioningPlayer = 0;
            G.currentPlayers = [1, 2];
            G.players[0].ship.shipPosition = ShipPosition.Island;
            G.players[0].ship.containers = [{ id: 'C99' as const, color: ContainerColor.White }];
            G.players[1].pointCard = pointCards[0];
            G.players[1].money = 30;
            G.players[1].containersOnIsland = [
                { id: 'C1' as const, color: ContainerColor.White },
                { id: 'C2' as const, color: ContainerColor.White },
                { id: 'C3' as const, color: ContainerColor.Black },
                { id: 'C4' as const, color: ContainerColor.Black },
            ];
            G.players[1].availableMoves = availableMoves(G, G.players[1]);

            const ir = buildGameContextIR(G, 1);
            const bid = computeOptimalBid(G, 1, ir, BALANCED_PARAMS);
            expect(bid.targetTotalBid).to.equal(0);
            expect(bid.needsLoan).to.equal(false);
        });

        it('declines a $0 bid when cargo has positive marginal island value, and accepts a generous high bid', () => {
            const G = setup(3, {}, 'tactic-accept-decline');
            G.phase = Phase.AcceptDecline;
            G.auctioningPlayer = 0;
            G.highestBidders = [1];
            G.currentPlayers = [0];
            G.players[0].pointCard = pointCards[0]; // White=10, Tan=6
            G.players[0].money = 20;
            G.players[0].containersOnIsland = [
                { id: 'C1' as const, color: ContainerColor.Black },
                { id: 'C2' as const, color: ContainerColor.Black },
            ];
            G.players[0].ship.shipPosition = ShipPosition.Island;
            G.players[0].ship.containers = [
                { id: 'C3' as const, color: ContainerColor.White },
                { id: 'C4' as const, color: ContainerColor.Tan },
            ];

            // Case 1: $0 bid -> Decline (free +16 island value vs $0 accept!)
            G.players[1].bid = 0;
            G.players[1].showBid = true;
            G.players[0].availableMoves = availableMoves(G, G.players[0]);
            const irZero = buildGameContextIR(G, 0);
            const decZero = evaluateAcceptDecline(G, 0, irZero, BALANCED_PARAMS);
            expect(decZero.preferDecline).to.equal(true);

            // Case 2: $15 bid -> Accept (+$30 cash beats paying $15 for +16 island value!)
            G.players[1].bid = 15;
            G.players[0].availableMoves = availableMoves(G, G.players[0]);
            const irHigh = buildGameContextIR(G, 0);
            const decHigh = evaluateAcceptDecline(G, 0, irHigh, BALANCED_PARAMS);
            expect(decHigh.preferDecline).to.equal(false);
        });

        it('does not over-shade a high-value late-game bundle when rivals have cash (human audit regression)', () => {
            const G = setup(4, {}, 'tactic-no-overshade');
            G.round = 16;
            G.phase = Phase.Bid;
            G.auctioningPlayer = 0;
            G.currentPlayers = [1, 2, 3];
            // Simulate late game (~80% endgame proximity)
            G.containersLeft = G.containersLeft.filter(
                (c) => c.color !== ContainerColor.Tan && c.color !== ContainerColor.Brown
            );
            G.containersLeft.push(
                { id: 'C901' as const, color: ContainerColor.Brown },
                { id: 'C902' as const, color: ContainerColor.Brown }
            );
            G.players[0].ship.shipPosition = ShipPosition.Island;
            // Cargo worth +32 to P2 (card[0]: White=10, Orange=5/10*, Tan=6, Brown=4, Black=2)
            G.players[0].ship.containers = [
                { id: 'C801' as const, color: ContainerColor.White },
                { id: 'C802' as const, color: ContainerColor.White },
                { id: 'C803' as const, color: ContainerColor.Tan },
                { id: 'C804' as const, color: ContainerColor.Tan },
            ];
            G.players[2].pointCard = pointCards[0];
            G.players[2].money = 39;
            G.players[2].containersOnIsland = [
                { id: 'C701' as const, color: ContainerColor.Black },
                { id: 'C702' as const, color: ContainerColor.Black },
                { id: 'C703' as const, color: ContainerColor.Black },
                { id: 'C704' as const, color: ContainerColor.Black },
            ];
            G.players[2].availableMoves = availableMoves(G, G.players[2]);

            const ir = buildGameContextIR(G, 2);
            const bid = computeOptimalBid(G, 2, ir, BALANCED_PARAMS);
            // Must bid competitively (>= $14) rather than over-shading down to ~$7
            expect(bid.targetTotalBid).to.be.at.least(14);
            expect(bid.targetTotalBid).to.be.at.most(29);
        });

        it('values early multi-container bundles with forward-looking plurality buffer (human audit regression)', () => {
            const G = setup(4, {}, 'tactic-early-bundle');
            G.round = 4;
            G.phase = Phase.Bid;
            G.auctioningPlayer = 0;
            G.currentPlayers = [1, 2, 3];
            G.players[0].ship.shipPosition = ShipPosition.Island;
            // 4-container early bundle with 2x White (10pt) + Tan (6pt) + Brown (4pt) on empty island:
            // Myopic immediate value cancels White -> only $10, but long-term value is ~$24-$30!
            G.players[0].ship.containers = [
                { id: 'C811' as const, color: ContainerColor.White },
                { id: 'C812' as const, color: ContainerColor.White },
                { id: 'C813' as const, color: ContainerColor.Tan },
                { id: 'C814' as const, color: ContainerColor.Brown },
            ];
            G.players[1].pointCard = pointCards[0];
            G.players[1].money = 20;
            G.players[1].containersOnIsland = [];
            G.players[1].availableMoves = availableMoves(G, G.players[1]);

            const ir = buildGameContextIR(G, 1);
            const bid = computeOptimalBid(G, 1, ir, BALANCED_PARAMS);
            // With forward-looking valuation, bot should bid at least $10 (vs ~$5 myopic)
            expect(bid.targetTotalBid).to.be.at.least(10);
        });

        it('discovers single-turn Sail(OpenSea) -> Sail(Island) shipping combo via kind-diverse beam', () => {
            const G = setup(4, {}, 'tactic-sail-combo');
            G.round = 8;
            const seat = G.currentPlayers[0];
            const me = G.players[seat];
            const other = (seat + 1) % 4;
            me.money = 20;
            me.actions = 2;
            me.ship.shipPosition = ShipPosition[`PlayerHarbor${other}1` as keyof typeof ShipPosition];
            me.ship.containers = [
                { id: 'C821' as const, color: ContainerColor.White },
                { id: 'C822' as const, color: ContainerColor.Orange },
                { id: 'C823' as const, color: ContainerColor.Tan },
                { id: 'C824' as const, color: ContainerColor.Brown },
            ];
            me.availableMoves = availableMoves(G, me);

            const decision = chooseBotMove(G, seat, move, BALANCED_PARAMS);
            // Must choose Sail(OpenSea) -> Sail(Island) to cash in a 4-container shipment!
            expect(decision.move.name).to.equal(MoveName.Sail);
            expect(decision.move.data).to.equal(ShipPosition.OpenSea);
            expect(decision.plan.some((m) => m.name === MoveName.Sail && m.data === ShipPosition.Island)).to.equal(
                true
            );
        });

        it('replaces dropped players with the bot through game completion and exact replay', async () => {
            let G = await wrapper.init(4, [], {}, 'drop-full-game');
            for (let i = 0; i < 4; i++) G.players[i].name = `P${i}`;

            // Advance into round 2
            while (G.round === 1) {
                G = wrapper.moveAI(G, G.currentPlayers[0]);
            }

            // Drop seat 1 in round 2; seat 1 should keep playing via the bot automatically!
            G = await wrapper.dropPlayer(G, 1);
            expect(G.players[1].isDropped).to.equal(true);
            expect(wrapper.cancelled(G)).to.equal(false);

            let turns = 0;
            while (!wrapper.ended(G) && turns < 300) {
                const seat = G.currentPlayers[0];
                expect(G.players[seat].isDropped, 'dropped seat must be auto-advanced by wrapper').to.equal(false);
                G = wrapper.moveAI(G, seat);
                turns++;
            }

            expect(wrapper.ended(G)).to.equal(true);
            const droppedMovesAfterDrop = G.log.filter((e) => e.type === 'move' && e.player === 1).length;
            expect(droppedMovesAfterDrop).to.be.greaterThan(5);
            expect(JSON.parse(JSON.stringify(wrapper.replay(JSON.parse(JSON.stringify(G)))))).to.deep.equal(
                JSON.parse(JSON.stringify(G))
            );
        });
    });

    describe('strength vs legacyMoveAI', () => {
        it('decisively beats legacyMoveAI across paired-deal 4-player games', () => {
            const deals = 3;
            let botWins = 0;
            let totalGames = 0;

            for (let d = 0; d < deals; d++) {
                const seed = `strength-4p-${d}`;
                for (let botSeat = 0; botSeat < 4; botSeat++) {
                    const origRandom = Math.random;
                    Math.random = seedrandom(`${seed}:legacy`);
                    try {
                        let G = setup(4, {}, seed);
                        let turns = 0;
                        while (!ended(G) && turns < 450) {
                            const seat = G.currentPlayers[0];
                            if (seat === botSeat) {
                                G = playBotTurn(G, seat, move, BALANCED_PARAMS);
                            } else {
                                for (let i = 0; i < 500 && !ended(G) && G.currentPlayers.includes(seat); i++) {
                                    G = legacyMoveAI(G, seat);
                                    if (G.newTurn !== false) break;
                                }
                                G.newTurn = true;
                            }
                            turns++;
                        }
                        expect(ended(G)).to.equal(true);
                        const ranks = wrapper.rankings(G);
                        totalGames++;
                        if (ranks[botSeat] === 1) botWins++;
                    } finally {
                        Math.random = origRandom;
                    }
                }
            }

            // 12 paired games (baseline random = 25% = 3 wins); expect >= 75% win rate!
            expect(botWins).to.be.at.least(Math.ceil(totalGames * 0.75));
        });
    });
});
