import {
    isPlatformUndoActive,
    listenPlatformUndoMessages,
    mergePlatformUndo,
    NO_PLATFORM_UNDO,
    parsePlatformUndoMessage,
    undoSecondsLeft,
} from '@/platform-undo';
import { describe, expect, it, vi } from 'vitest';

const deadline = Date.now() + 42_000;

describe('platform undo signals', () => {
    it('merges either delivery order and preserves a deadline through late boolean and null signals', () => {
        const callbackFirst = mergePlatformUndo(NO_PLATFORM_UNDO, true);
        expect(callbackFirst).toEqual({ available: true, expiresAt: null });
        expect(mergePlatformUndo(callbackFirst, true, deadline)).toEqual({ available: true, expiresAt: deadline });
        const messageFirst = mergePlatformUndo(NO_PLATFORM_UNDO, true, deadline);
        expect(mergePlatformUndo(messageFirst, true)).toEqual(messageFirst);
        expect(mergePlatformUndo(messageFirst, true, null)).toEqual(messageFirst);
        expect(mergePlatformUndo(messageFirst, false)).toEqual(NO_PLATFORM_UNDO);
        expect(mergePlatformUndo(NO_PLATFORM_UNDO, true, null)).toEqual(callbackFirst);
        expect(mergePlatformUndo(messageFirst, true, deadline + 1000).expiresAt).toBe(deadline + 1000);
        expect(mergePlatformUndo(messageFirst, true, NaN)).toEqual(messageFirst);
    });

    it('parses both host message formats and rejects malformed payloads', () => {
        for (const type of ['undo:state', 'undo:available']) {
            expect(parsePlatformUndoMessage({ type, available: true, expiresAt: deadline })).toEqual({
                available: true,
                expiresAt: deadline,
            });
            expect(parsePlatformUndoMessage({ type, available: false, expiresAt: deadline })).toEqual({
                available: false,
            });
            expect(parsePlatformUndoMessage({ type, available: true })).toEqual({ available: true });
            expect(parsePlatformUndoMessage({ type, available: true, expiresAt: Infinity })).toEqual({
                available: true,
            });
            expect(parsePlatformUndoMessage({ type, available: true, expiresAt: null })).toEqual({
                available: true,
                expiresAt: null,
            });
        }
        for (const payload of [
            null,
            1,
            {},
            { type: 'undo', available: true },
            { type: 'undo:state', available: 'yes' },
        ]) {
            expect(parsePlatformUndoMessage(payload)).toBeNull();
        }
    });

    it('expires at the deadline, but untimed solo undo remains active', () => {
        const timed = mergePlatformUndo(NO_PLATFORM_UNDO, true, deadline);
        expect(undoSecondsLeft(timed, deadline - 1001)).toBe(2);
        expect(undoSecondsLeft(timed, deadline - 1)).toBe(1);
        expect(undoSecondsLeft(timed, deadline)).toBe(0);
        expect(isPlatformUndoActive(timed, deadline)).toBe(false);
        expect(isPlatformUndoActive(mergePlatformUndo(timed, true), deadline + 1)).toBe(false);
        const solo = mergePlatformUndo(NO_PLATFORM_UNDO, true);
        expect(isPlatformUndoActive(solo, deadline + 9999)).toBe(true);
        expect(undoSecondsLeft(solo)).toBeNull();
    });

    it('rejects foreign-window and null sources when standalone, but accepts self-posted messages', () => {
        let listener: ((event: MessageEvent) => void) | undefined;
        const win = {
            addEventListener: vi.fn((_name, fn) => (listener = fn)),
            removeEventListener: vi.fn(),
        } as unknown as Window;
        Object.defineProperty(win, 'parent', { value: win });
        const onUpdate = vi.fn();
        const stop = listenPlatformUndoMessages(win, onUpdate);
        for (const type of ['undo:state', 'undo:available']) {
            const send = (source: Window | null) =>
                listener!({ source, data: { type, available: true, expiresAt: deadline } } as MessageEvent);
            onUpdate.mockClear();
            send({} as Window);
            send(null);
            expect(onUpdate).not.toHaveBeenCalled();
            send(win);
            expect(onUpdate).toHaveBeenCalledExactlyOnceWith(true, deadline);
        }
        stop();
    });

    it('accepts only parent messages when framed and removes the listener on cleanup', () => {
        const parent = {} as Window;
        let listener: ((event: MessageEvent) => void) | undefined;
        const win = {
            parent,
            addEventListener: vi.fn((_name, fn) => (listener = fn)),
            removeEventListener: vi.fn(),
        } as unknown as Window;
        const onUpdate = vi.fn();
        const stop = listenPlatformUndoMessages(win, onUpdate);
        const send = (source: Window, type: string) =>
            listener!({ source, data: { type, available: true, expiresAt: deadline } } as MessageEvent);
        send({} as Window, 'undo:state');
        expect(onUpdate).not.toHaveBeenCalled();
        send(parent, 'undo:state');
        send(parent, 'undo:available');
        expect(onUpdate).toHaveBeenCalledTimes(2);
        expect(onUpdate).toHaveBeenCalledWith(true, deadline);
        stop();
        expect(win.removeEventListener).toHaveBeenCalledWith('message', listener);
    });
});
