export interface PlatformUndo {
    available: boolean;
    expiresAt: number | null;
}

export const NO_PLATFORM_UNDO: PlatformUndo = { available: false, expiresAt: null };

/** A boolean callback must not erase a deadline delivered by postMessage (in either order). */
export function mergePlatformUndo(current: PlatformUndo, available: boolean, expiresAt?: number | null): PlatformUndo {
    if (!available) return NO_PLATFORM_UNDO;
    // Retain even an elapsed deadline: a late boolean callback must not revive an expired offer.
    const deadline =
        typeof expiresAt === 'number' && Number.isFinite(expiresAt)
            ? expiresAt
            : current.available && current.expiresAt !== null
            ? current.expiresAt
            : null;
    return { available: true, expiresAt: deadline };
}

export function parsePlatformUndoMessage(data: unknown): { available: boolean; expiresAt?: number | null } | null {
    if (!data || typeof data !== 'object') return null;
    const value = data as Record<string, unknown>;
    if ((value.type !== 'undo:available' && value.type !== 'undo:state') || typeof value.available !== 'boolean')
        return null;
    if (!value.available) return { available: false };
    if (value.expiresAt === null) return { available: true, expiresAt: null };
    if (typeof value.expiresAt === 'number' && Number.isFinite(value.expiresAt))
        return { available: true, expiresAt: value.expiresAt };
    return { available: true };
}

export function listenPlatformUndoMessages(
    win: Window,
    onUpdate: (available: boolean, expiresAt?: number | null) => void
): () => void {
    const listener = (event: MessageEvent) => {
        // Trust only the parent (the window itself when standalone), never another window.
        if (event.source !== win.parent) return;
        const update = parsePlatformUndoMessage(event.data);
        if (update) onUpdate(update.available, update.expiresAt);
    };
    win.addEventListener('message', listener);
    return () => win.removeEventListener('message', listener);
}

export function undoSecondsLeft(undo: PlatformUndo, now = Date.now()): number | null {
    if (!undo.available || undo.expiresAt === null) return null;
    return Math.max(0, Math.ceil((undo.expiresAt - now) / 1000));
}

export function isPlatformUndoActive(undo: PlatformUndo, now = Date.now()): boolean {
    return undo.available && (undo.expiresAt === null || undo.expiresAt > now);
}
