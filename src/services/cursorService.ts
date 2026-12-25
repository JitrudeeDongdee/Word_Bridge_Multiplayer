import { ref, set, remove, onValue, onDisconnect, type Unsubscribe } from 'firebase/database';
import { db } from './firebase';

/**
 * Live cursors: where each player's pointer is on the board, so a party can see each other
 * point and click. Kept at `cursors/{roomId}/{uid}`, outside `rooms/{roomId}`: the room listener
 * re-reads the whole room on any change, and cursor moves must not trigger that.
 *
 * x / y are board (flow) coordinates, so they line up for everyone whatever their pan or zoom.
 * c counts clicks: a change tells the others to draw a click ripple. h = pointer left the board.
 */
export interface CursorState {
  x: number;
  y: number;
  c: number;
  h?: boolean;
}

/** Fastest a player sends their pointer: about 10 updates a second while it moves. */
export const CURSOR_SEND_MS = 100;

const cursorRef = (roomId: string, uid: string) => ref(db, `cursors/${roomId}/${uid}`);

export function writeCursor(roomId: string, uid: string, state: CursorState): Promise<void> {
  const value: Record<string, number | boolean> = {
    x: Math.round(state.x),
    y: Math.round(state.y),
    c: state.c,
  };
  if (state.h) value.h = true;
  return set(cursorRef(roomId, uid), value);
}

/** Removes this player's cursor when the connection drops (tab closed, network gone). */
export function removeCursorOnDisconnect(roomId: string, uid: string): Promise<void> {
  return onDisconnect(cursorRef(roomId, uid)).remove();
}

export function clearCursor(roomId: string, uid: string): Promise<void> {
  return Promise.all([
    onDisconnect(cursorRef(roomId, uid)).cancel(),
    remove(cursorRef(roomId, uid)),
  ]).then(() => undefined);
}

export function subscribeCursors(
  roomId: string,
  callback: (cursors: Record<string, CursorState>) => void,
): Unsubscribe {
  return onValue(
    ref(db, `cursors/${roomId}`),
    (snap) => callback((snap.val() as Record<string, CursorState> | null) ?? {}),
    () => callback({}),
  );
}
