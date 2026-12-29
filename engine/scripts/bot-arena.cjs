#!/usr/bin/env node
/**
 * Paired-deal self-play arena for Container bots.
 *
 * Usage (after `npm run build` inside `engine/`):
 *   node scripts/bot-arena.cjs --players 4 --deals 12 --lineup balanced,legacy,legacy,legacy
 *   node scripts/bot-arena.cjs --players 4 --deals 8 --lineup balanced,shipper,producer,bidder --offshore
 *
 * Each deal is played across all `players` seat rotations so seat order & starting card bias cancel out.
 */

const seedrandom = require('seedrandom');
const engine = require('../dist/src/engine');
const wrapper = require('../dist/wrapper');
const bot = require('../dist/src/bot');

function parseArgs(argv) {
    const opts = {
        players: 4,
        deals: 8,
        offshore: false,
        lineup: null,
        maxTurns: 400,
        seedPrefix: 'arena',
    };
    for (let i = 2; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--players' && argv[i + 1]) opts.players = parseInt(argv[++i], 10);
        else if (a === '--deals' && argv[i + 1]) opts.deals = parseInt(argv[++i], 10);
        else if (a === '--offshore') opts.offshore = true;
        else if (a === '--lineup' && argv[i + 1]) opts.lineup = argv[++i].split(',');
        else if (a === '--max-turns' && argv[i + 1]) opts.maxTurns = parseInt(argv[++i], 10);
        else if (a === '--seed' && argv[i + 1]) opts.seedPrefix = argv[++i];
    }
    if (!opts.lineup) {
        opts.lineup = ['balanced', ...Array(opts.players - 1).fill('legacy')];
    }
    if (opts.lineup.length !== opts.players) {
        throw new Error(`--lineup length (${opts.lineup.length}) must match --players (${opts.players})`);
    }
    return opts;
}

function playLegacyTurn(G, seat) {
    for (let i = 0; i < 500 && !engine.ended(G) && G.currentPlayers.includes(seat); i++) {
        G = engine.legacyMoveAI(G, seat);
        if (G.newTurn !== false) return G;
    }
    G.newTurn = true;
    return G;
}

function playOneGame(players, offshore, seed, seatAgents, maxTurns) {
    const origRandom = Math.random;
    Math.random = seedrandom(`${seed}:legacy`);
    try {
        let G = engine.setup(players, offshore ? { offshoreIsland: true } : {}, seed);
        for (let i = 0; i < players; i++) G.players[i].name = `P${i}`;

        let turns = 0;
        while (!engine.ended(G) && turns < maxTurns) {
            const seat = G.currentPlayers[0];
            const agent = seatAgents[seat];
            if (agent === 'legacy') {
                G = playLegacyTurn(G, seat);
            } else {
                const params = bot.getPresetParams(agent);
                G = bot.playBotTurn(G, seat, engine.move, params);
            }
            turns++;
        }

        const ended = engine.ended(G);
        const scores = ended ? engine.scores(G) : G.players.map(() => 0);
        const ranks = ended ? wrapper.rankings(G) : G.players.map(() => players);
        const auctions = G.log.filter(
            (e) => e.type === 'move' && (e.move.name === 'accept' || e.move.name === 'decline')
        );
        const accepts = auctions.filter((e) => e.move.name === 'accept');
        const bidPrices = accepts.map((e) => {
            const m = e.simple && e.simple.match(/bid of \$(\d+)/);
            return m ? parseInt(m[1], 10) : 0;
        });
        const seizures = G.log.filter(
            (e) => e.type === 'event' && e.event.interest && e.event.interest.includes('seizes')
        ).length;

        return {
            ended,
            turns,
            rounds: G.round,
            scores,
            ranks,
            islandCounts: G.players.map((p) => p.containersOnIsland.length),
            loansLeft: G.players.map((p) => p.loans.length),
            auctions: auctions.length,
            accepts: accepts.length,
            avgBid: bidPrices.length ? bidPrices.reduce((a, b) => a + b, 0) / bidPrices.length : 0,
            seizures,
        };
    } finally {
        Math.random = origRandom;
    }
}

function main() {
    const opts = parseArgs(process.argv);
    const n = opts.players;
    const stats = opts.lineup.map((name, slot) => ({
        slot,
        name,
        games: 0,
        wins: 0,
        rankSum: 0,
        scoreSum: 0,
        islandSum: 0,
        loanSum: 0,
    }));

    const t0 = Date.now();
    let totalGames = 0;
    let finishedGames = 0;
    let totalTurns = 0;
    let totalRounds = 0;
    let totalAuctions = 0;
    let totalAccepts = 0;
    let bidSum = 0;
    let totalSeizures = 0;

    for (let d = 0; d < opts.deals; d++) {
        const seed = `${opts.seedPrefix}-${n}p-${opts.offshore ? 'off' : 'cls'}-d${d}`;
        // Rotate seats so every slot plays every starting position & card on the same deal.
        for (let rot = 0; rot < n; rot++) {
            const seatAgents = new Array(n);
            const seatToSlot = new Array(n);
            for (let slot = 0; slot < n; slot++) {
                const seat = (slot + rot) % n;
                seatAgents[seat] = opts.lineup[slot];
                seatToSlot[seat] = slot;
            }

            const res = playOneGame(n, opts.offshore, seed, seatAgents, opts.maxTurns);
            totalGames++;
            totalTurns += res.turns;
            totalRounds += res.rounds;
            totalAuctions += res.auctions;
            totalAccepts += res.accepts;
            bidSum += res.avgBid;
            totalSeizures += res.seizures;
            if (!res.ended) continue;
            finishedGames++;

            const minRank = Math.min(...res.ranks);
            const winners = res.ranks.filter((r) => r === minRank).length;
            for (let seat = 0; seat < n; seat++) {
                const st = stats[seatToSlot[seat]];
                st.games++;
                if (res.ranks[seat] === minRank) st.wins += 1 / winners;
                st.rankSum += res.ranks[seat];
                st.scoreSum += res.scores[seat];
                st.islandSum += res.islandCounts[seat];
                st.loanSum += res.loansLeft[seat];
            }
        }
    }

    const elapsed = (Date.now() - t0) / 1000;
    console.log(
        `Arena [${opts.offshore ? 'Offshore' : 'Classic'} | ${n}p | ${
            opts.deals
        } deals x ${n} rot = ${totalGames} games]: ` +
            `${finishedGames}/${totalGames} ended in ${elapsed.toFixed(2)}s (${(
                totalGames / Math.max(0.01, elapsed)
            ).toFixed(1)} games/s, ` +
            `${((elapsed * 1000) / Math.max(1, totalTurns)).toFixed(1)} ms/turn)`
    );
    console.log(
        `  Avg rounds=${(totalRounds / totalGames).toFixed(1)}, turns=${(totalTurns / totalGames).toFixed(1)}, ` +
            `auctions=${(totalAuctions / totalGames).toFixed(1)} (acc ${(totalAccepts / totalGames).toFixed(
                1
            )}, avgBid=$${(bidSum / totalGames).toFixed(1)}), seizures=${(totalSeizures / totalGames).toFixed(2)}`
    );
    console.log('Slot Agent            WinRate  AvgRank  AvgScore  AvgIsl  AvgLoans');
    for (const st of stats) {
        const g = Math.max(1, st.games);
        console.log(
            `${String(st.slot).padEnd(4)} ${st.name.padEnd(16)} ${((st.wins / g) * 100).toFixed(1).padStart(6)}%  ${(
                st.rankSum / g
            )
                .toFixed(2)
                .padStart(7)}  ${(st.scoreSum / g).toFixed(1).padStart(8)}  ${(st.islandSum / g)
                .toFixed(1)
                .padStart(6)}  ${(st.loanSum / g).toFixed(2).padStart(8)}`
        );
    }
}

main();
