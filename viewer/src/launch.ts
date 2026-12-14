import { createViewer } from '@boardgamers/protocol/viewer';
import type { GameState, Move } from 'container-engine';
import { EventEmitter } from 'events';
import Vue from 'vue';
import Game from './components/Game.vue';
import { mountGameChat } from './game-chat';
import { createBoardThumbnail, installPlayerCards } from './host-presentation';
import { mountLocalization } from './localization';
import { listenPlatformUndoMessages, mergePlatformUndo, NO_PLATFORM_UNDO } from './platform-undo';
import { installActionSounds } from './sounds';
import type { Preferences } from './types/ui-data';

let dispose: (() => void) | undefined;

export function destroyViewer() {
    const cleanup = dispose;
    dispose = undefined;
    cleanup?.();
}

function launch(selector: string) {
    const target = document.querySelector(selector);
    if (!target) throw new Error(`Viewer mount point not found: ${selector}`);
    destroyViewer();
    const mountPoint = document.createElement('div');
    target.append(mountPoint);
    let params: {
        state: null | GameState;
        player?: number;
        emitter: EventEmitter;
        preferences: Preferences;
        undoAvailable: boolean;
        undoExpiresAt: number | null;
    } = {
        state: null,
        emitter: new EventEmitter(),
        undoAvailable: false,
        undoExpiresAt: null,
        // Observable so preference changes update the UI immediately: Game receives
        // this object as a prop, and Vue 2 does not deep-observe prop values coming
        // from a non-reactive parent — plain-object mutations (the in-game sound/help
        // toggles, platform preference pushes) would only paint on the next re-render.
        preferences: Vue.observable({
            bgs: {},
            sound: true,
            colorBlind: false,
            disableHelp: false,
        }),
    };

    const app = new Vue({
        render: (h) => h(Game, { props: params }, []),
    }).$mount(mountPoint);

    const thumbnail = createBoardThumbnail(app.$el);
    const localization = mountLocalization(target.ownerDocument.body);
    // The protocol callback supplies a boolean; parent messages can also supply a deadline.
    // Either may arrive first, so keep both in one merged offer.
    let undoOffer = NO_PLATFORM_UNDO;
    let replaying = false;
    const updateUndo = () => {
        params.undoAvailable = undoOffer.available && !replaying;
        params.undoExpiresAt = undoOffer.expiresAt;
        app.$forceUpdate();
    };
    const offerUndo = (available: boolean, expiresAt?: number | null) => {
        undoOffer = mergePlatformUndo(undoOffer, available, expiresAt);
        updateUndo();
    };
    const removeUndoMessages = listenPlatformUndoMessages(window, offerUndo);
    const viewer = createViewer<GameState, Move[]>({
        async onThumbnail(size) {
            await app.$nextTick();
            return thumbnail.render(app.$el.querySelector('#scene'), size, '#c6deda', '[data-thumbnail-omit]');
        },
        async onState(data) {
            await localization.ready;
            localization.setState(data);
            params.state = data;
            app.$forceUpdate();
            await app.$nextTick();
        },
        onPlayer(data) {
            params.player = data.index;
            app.$forceUpdate();
        },
        onUndoAvailable(available) {
            offerUndo(available);
        },
        async onPreferences(data) {
            if (!(await localization.setLocale(data.locale))) {
                return;
            }
            Object.assign(params.preferences, data);
            params.preferences.bgs = (data.bgs ?? {}) as NonNullable<Preferences['bgs']>;
            app.$forceUpdate();
        },
        async onLog(logData) {
            const data = logData.data as { state?: GameState } | undefined;
            // Tentative purchases are echoed only to the acting viewer.
            if (data?.state) {
                params.state = data.state;
                app.$forceUpdate();
                await app.$nextTick();
            } else viewer.fetchState();
        },
    });
    const item = viewer.emitter;
    params.emitter.on('move', (moves: Move[]) => viewer.move(moves));
    params.emitter.on('fetchState', () => viewer.fetchState());
    params.emitter.on('addLog', (data: string[]) => viewer.addLog(data));
    params.emitter.on('replaceLog', (data: string[]) => viewer.replaceLog(data));
    params.emitter.on('replay:info', (info) => viewer.setReplayInfo(info));
    params.emitter.on('update:preference', ({ name, value }) => viewer.updatePreference(name, value));
    params.emitter.on('undo', () => viewer.undo());
    item.on('replay:start', () => {
        replaying = true;
        updateUndo();
    });
    item.on('replay:end', () => {
        replaying = false;
        updateUndo();
    });
    installActionSounds(item);
    const removeCards = installPlayerCards(app.$el, viewer);
    const removeChat = mountGameChat(item, app.$el);
    app.$once('hook:beforeDestroy', () => {
        localization.destroy();
        removeUndoMessages();
        removeCards();
        thumbnail.destroy();
        removeChat();
        viewer.destroy();
        params.emitter.removeAllListeners();
    });
    dispose = () => {
        app.$destroy();
        target.replaceChildren();
    };
    return item;
}

export default launch;
