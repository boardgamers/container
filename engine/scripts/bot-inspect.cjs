#!/usr/bin/env node
/**
 * Inspect Container's GameContextIR and compare a human game log (or fixture JSON)
 * against what the bot would play at each decision point.
 *
 * Usage (after `npm run build` inside `engine/`):
 *   node scripts/bot-inspect.cjs src/fixtures/Abstract-judge-7215.json --limit 15
 *   node scripts/bot-inspect.cjs src/fixtures/Abstract-judge-7215.json --phase bid
 */

const fs = require('fs');
const path = require('path');
const engine = require('../dist/src/engine');
const bot = require('../dist/src/bot');

function parseArgs(argv) {
    const opts = {
        file: null,
        limit: 20,
        phase: null,
        preset: 'balanced',
        showIR: true,
    };
    for (let i = 2; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--limit' && argv[i + 1]) opts.limit = parseInt(argv[++i], 10);
        else if (a === '--phase' && argv[i + 1]) opts.phase = argv[++i];
        else if (a === '--preset' && argv[i + 1]) opts.preset = argv[++i];
        else if (a === '--no-ir') opts.showIR = false;
        else if (!a.startsWith('-')) opts.file = a;
    }
    return opts;
}

function summarizeMove(move) {
    if (!move) return 'none';
    const extra = move.extraData ? ` ${JSON.stringify(move.extraData)}` : '';
    const data = typeof move.data === 'object' ? JSON.stringify(move.data) : String(move.data);
    return `${move.name}(${data})${extra}`;
}

function main() {
    const opts = parseArgs(process.argv);
    if (!opts.file) {
        console.error(
            'Usage: node scripts/bot-inspect.cjs <game-state.json> [--limit N] [--phase move|bid|acceptDecline]'
        );
        process.exit(1);
    }

    const raw = JSON.parse(fs.readFileSync(path.resolve(opts.file), 'utf8'));
    const params = bot.getPresetParams(opts.preset);

    const hasMoves = Array.isArray(raw.log) && raw.log.some((e) => e.type === 'move');
    if (!hasMoves) {
        // Single snapshot inspection (like initial fixture state)
        const seat = raw.currentPlayers[0];
        const ir = bot.buildGameContextIR(raw, seat);
        console.log(bot.formatIRSummary(ir));
        const decision = bot.chooseBotMove(raw, seat, engine.move, params);
        console.log(`Bot (${opts.preset}) top candidates (${decision.nodesExpanded} nodes):`);
        for (const c of decision.candidates.slice(0, 6)) {
            console.log(`  [${c.score.toFixed(2)}] ${c.label} -> ${c.plan.map((m) => m.name).join(' -> ')}`);
        }
        return;
    }

    // Replay logged moves from setup and compare human vs bot at turn boundaries!
    let G = engine.setup(raw.players.length, raw.options || {}, raw.seed);
    for (let i = 0; i < raw.players.length; i++) {
        G.players[i].name = raw.players[i].name || `P${i}`;
    }

    let shown = 0;
    let totalChecks = 0;
    let exactKindMatches = 0;
    let maxCashErr = 0;

    for (const entry of raw.log) {
        if (entry.type !== 'move') continue;
        const seat = entry.player;

        // Audit only at committed turn starts or Bid / AcceptDecline decisions.
        const isTurnStart = G.newTurn !== false || G.phase !== 'move';
        if (isTurnStart && (!opts.phase || G.phase === opts.phase)) {
            const ir = bot.buildGameContextIR(G, seat);
            for (let p = 0; p < G.players.length; p++) {
                const err = Math.abs(ir.players[p].publicCash - G.players[p].money);
                if (err > maxCashErr) maxCashErr = err;
            }
            const decision = bot.chooseBotMove(G, seat, engine.move, params);
            totalChecks++;
            const match = decision.move.name === entry.move.name;
            if (match) exactKindMatches++;

            if (shown < opts.limit) {
                shown++;
                if (opts.showIR) console.log(bot.formatIRSummary(ir));
                console.log(
                    `  HUMAN P${seat}: ${entry.simple || summarizeMove(entry.move)} | BOT: ${
                        decision.candidates[0] ? decision.candidates[0].label : summarizeMove(decision.move)
                    } (${match ? 'SAME KIND' : 'DIFF'})`
                );
                for (const c of decision.candidates.slice(0, 4)) {
                    console.log(`    [${c.score.toFixed(2)}] ${c.label} -> ${c.plan.map((m) => m.name).join(' -> ')}`);
                }
            }
        }

        G = engine.move(G, entry.move, seat);
    }

    console.log(
        `\nAudit summary: ${totalChecks} decisions inspected, move-kind agreement=${exactKindMatches}/${totalChecks} (${(
            (exactKindMatches / Math.max(1, totalChecks)) *
            100
        ).toFixed(1)}%), max publicCash reconstruction error=$${maxCashErr}`
    );
}

main();
