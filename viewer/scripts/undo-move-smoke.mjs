import assert from 'node:assert/strict';

// "Undo my move": untimed solo and timed multiplayer offers share the BGS undo request.
export async function checkUndoMove(page, engine) {
    const earlier = JSON.parse(JSON.stringify(engine.setup(3, {}, 'undo-move')));
    earlier.players.forEach((player, index) => {
        player.name = ['You', 'Ada', 'Bruno'][index];
    });
    const seat = earlier.currentPlayers[0];
    const later = engine.move(JSON.parse(JSON.stringify(earlier)), { name: 'pass', data: true }, seat);
    assert.ok(later.log.length > earlier.log.length);
    await page.evaluate(
        ({ later, seat }) => {
            // Remove the thumbnail overlay left by the preceding presentation test.
            document.querySelector('.bgs-board-thumbnail')?.remove();
            window.undoRequests = 0;
            host.on('undo', () => undoRequests++);
            host.emit('preferences', { sound: false, analysis: false });
            host.emit('player', { index: seat });
            host.emit('state', later);
        },
        { later, seat }
    );
    const control = page.locator('[data-board-control="undo-move"]');
    const turnUndo = page.locator('[data-board-control="undo"]');
    const status = page.locator('.statusBar span');
    await turnUndo.waitFor();
    assert.equal(await turnUndo.getAttribute('aria-disabled'), 'true');
    assert.equal(await turnUndo.locator('image').count(), 0, 'undo does not depend on an external image');
    assert.equal(await turnUndo.locator('.undo-icon path').getAttribute('fill'), 'silver');
    assert.equal(await control.count(), 0, 'hidden until BGS offers it');

    await page.evaluate(() => host.emit('undo:available', true));
    await control.waitFor();
    assert.equal(await control.getAttribute('aria-label'), 'Undo my move');
    assert.equal(await control.locator('.undo-icon path').getAttribute('fill'), 'black');
    await control.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    const iconBounds = await control.locator('.undo-icon path').boundingBox();
    assert.ok(iconBounds.width > 10 && iconBounds.height > 10, 'undo arrow renders within the button');
    await page.screenshot({ path: '/tmp/moon-13e4a412-container-undo.png', fullPage: true });
    assert.equal(await control.locator('title').textContent(), 'Undo my move');
    assert.equal(await turnUndo.count(), 0, 'it stands in for the in-turn undo');
    assert.doesNotMatch(await status.textContent(), /your turn/);
    await control.click();
    assert.equal(await page.evaluate(() => undoRequests), 1, 'clicking asks BGS to undo');

    // BGS then sends the earlier position: the move count goes down.
    await page.evaluate((earlier) => host.emit('state', earlier), earlier);
    await page.waitForFunction(() => document.querySelector('.statusBar span')?.textContent === "It's your turn!");
    assert.equal(
        await page.locator('.journal-entry').count(),
        earlier.log.length,
        'the journal drops the moves taken back'
    );

    // Hidden while BGS replays history, for spectators and in analysis.
    const emit = (event) =>
        page.evaluate((event) => {
            if (typeof event === 'string') host.emit(event);
            else for (const [name, value] of Object.entries(event)) host.emit(name, value);
        }, event);
    for (const [enter, leave] of [
        ['replay:start', 'replay:end'],
        [{ player: {} }, { player: { index: seat } }],
        [{ preferences: { sound: false, analysis: true } }, { preferences: { sound: false, analysis: false } }],
    ]) {
        await emit(enter);
        await control.waitFor({ state: 'detached' });
        assert.equal(await turnUndo.count(), 1);
        await emit(leave);
        await control.waitFor();
    }

    // Multiplayer: deadline arrives in a parent postMessage, before or after the boolean callback.
    const postUndo = (type, ms) =>
        page.evaluate(
            ({ type, ms }) => {
                window.postMessage({ type, available: true, expiresAt: Date.now() + ms }, '*');
            },
            { type, ms }
        );
    await page.evaluate((later) => host.emit('state', later), later);
    await page.waitForFunction(() => document.querySelector('.statusBar span')?.textContent !== "It's your turn!");
    await postUndo('undo:state', 4800);
    await page.waitForFunction(() => document.querySelector('.undo-countdown')?.textContent?.trim().endsWith('s'));
    await page.evaluate(() => host.emit('undo:available', true));
    assert.match(await control.locator('.undo-countdown').textContent(), /^[1-5]s$/);
    await control.scrollIntoViewIfNeeded();
    await page.screenshot({ path: '/tmp/moon-13e4a412-container-undo.png', fullPage: true });
    const initialSeconds = Number((await control.locator('.undo-countdown').textContent()).trim().slice(0, -1));
    await page.waitForFunction(
        (initial) => Number(document.querySelector('.undo-countdown')?.textContent?.trim().slice(0, -1)) < initial,
        initialSeconds
    );
    await control.click();
    await page.evaluate(() =>
        document
            .querySelector('[data-board-control="undo-move"]')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    );
    assert.equal(await page.evaluate(() => undoRequests), 2, 'pending undo ignores duplicate clicks');
    assert.equal(await control.getAttribute('aria-disabled'), 'true');
    await postUndo('undo:available', 5000);
    await control.waitFor();
    assert.equal(await control.getAttribute('aria-disabled'), 'true', 'deadline refresh must not unlock pending undo');
    await page.evaluate(() =>
        document
            .querySelector('[data-board-control="undo-move"]')
            ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    );
    assert.equal(await page.evaluate(() => undoRequests), 2);
    await page.evaluate((earlier) => host.emit('state', JSON.parse(JSON.stringify(earlier))), earlier);
    await page.waitForFunction(
        () => document.querySelector('[data-board-control="undo-move"]')?.getAttribute('aria-disabled') === 'false'
    );

    await page.evaluate(() => host.emit('undo:available', false));
    await control.waitFor({ state: 'detached' });
    await page.evaluate(() => host.emit('undo:available', true));
    await control.waitFor();
    assert.equal(await control.locator('.undo-countdown').count(), 0, 'solo boolean offers remain untimed');
    await postUndo('undo:available', 2100);
    await page.waitForFunction(() => document.querySelector('.undo-countdown')?.textContent?.trim().endsWith('s'));
    await page.evaluate(() => host.emit('undo:available', true));
    assert.match(
        await control.locator('.undo-countdown').textContent(),
        /^[1-3]s$/,
        'callback-first deadline survives a later callback'
    );
    await page.evaluate(() => host.emit('undo:available', false));
    await postUndo('undo:state', 650);
    await control.waitFor();
    await control.waitFor({ state: 'detached', timeout: 5000 });
    assert.equal(await turnUndo.count(), 1, 'expired offer restores in-turn undo');
    await page.evaluate(() => host.emit('undo:available', false));
    await page.evaluate(() => host.emit('undo:available', true));
    await control.waitFor();

    // Translated like the other board controls.
    await page.evaluate(() => host.emit('preferences', { sound: false, analysis: false, locale: 'fr' }));
    await page.waitForFunction(
        () =>
            document.querySelector('[data-board-control="undo-move"]')?.getAttribute('aria-label') ===
            'Annuler mon coup'
    );
    await page.evaluate(() => host.emit('preferences', { sound: false, analysis: false, locale: 'en' }));
    await page.waitForFunction(
        () => document.querySelector('[data-board-control="undo-move"]')?.getAttribute('aria-label') === 'Undo my move'
    );

    await page.evaluate(() => host.emit('undo:available', false));
    await control.waitFor({ state: 'detached' });
    assert.equal(await turnUndo.count(), 1);
    assert.equal(await page.evaluate(() => undoRequests), 2);
}
