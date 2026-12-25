import { useEffect, useState } from 'react';
import { ViewportPortal, useReactFlow, useStore } from '@xyflow/react';
import type { Player } from '../types';
import {
  CURSOR_SEND_MS,
  clearCursor,
  removeCursorOnDisconnect,
  subscribeCursors,
  writeCursor,
  type CursorState,
} from '../services/cursorService';

interface LiveCursorsProps {
  roomId: string;
  playerId: string;
  players: Record<string, Player>;
  playerColorMap: Record<string, string>;
}

/**
 * Shows every other player's pointer on the board in real time, with their name and a ripple
 * when they click, and sends this player's own pointer. Must be rendered inside <ReactFlow>.
 */
export default function LiveCursors({ roomId, playerId, players, playerColorMap }: LiveCursorsProps) {
  const domNode = useStore((s) => s.domNode);
  const zoom = useStore((s) => s.transform[2]);
  const { screenToFlowPosition } = useReactFlow();
  const [cursors, setCursors] = useState<Record<string, CursorState>>({});

  // ---- Send this player's pointer (throttled) -------------------------------------------
  useEffect(() => {
    if (!domNode) return;
    let clicks = 0;
    let pending: CursorState | null = null;
    let lastSent = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const flush = () => {
      timer = null;
      if (!pending) return;
      lastSent = performance.now();
      writeCursor(roomId, playerId, pending).catch(() => {});
      pending = null;
    };
    const queue = (state: CursorState, now = false) => {
      pending = state;
      const wait = CURSOR_SEND_MS - (performance.now() - lastSent);
      if (now || wait <= 0) {
        if (timer) clearTimeout(timer);
        flush();
      } else if (!timer) {
        timer = setTimeout(flush, wait);
      }
    };
    const at = (e: PointerEvent) => screenToFlowPosition({ x: e.clientX, y: e.clientY });

    const onMove = (e: PointerEvent) => queue({ ...at(e), c: clicks });
    const onDown = (e: PointerEvent) => {
      clicks += 1;
      queue({ ...at(e), c: clicks }, true);
    };
    const onLeave = (e: PointerEvent) => {
      // Touch ends with a leave too: keep the dot where the finger lifted
      if (e.pointerType !== 'mouse') return;
      queue({ ...at(e), c: clicks, h: true }, true);
    };

    removeCursorOnDisconnect(roomId, playerId).catch(() => {});
    domNode.addEventListener('pointermove', onMove);
    domNode.addEventListener('pointerdown', onDown);
    domNode.addEventListener('pointerleave', onLeave);
    return () => {
      domNode.removeEventListener('pointermove', onMove);
      domNode.removeEventListener('pointerdown', onDown);
      domNode.removeEventListener('pointerleave', onLeave);
      if (timer) clearTimeout(timer);
      clearCursor(roomId, playerId).catch(() => {});
    };
  }, [domNode, roomId, playerId, screenToFlowPosition]);

  // ---- Receive everyone else's ------------------------------------------------------------
  // ripple[uid] = the click count to draw a ripple for; only clicks made after this player first
  // saw that cursor (a cursor that already has clicks on it must not ripple when it appears).
  const [ripples, setRipples] = useState<Record<string, number>>({});
  useEffect(() => {
    const firstSeen: Record<string, number> = {};
    return subscribeCursors(roomId, (all) => {
      const next: Record<string, number> = {};
      for (const [uid, cur] of Object.entries(all)) {
        if (firstSeen[uid] === undefined) firstSeen[uid] = cur.c;
        if (cur.c > firstSeen[uid]) next[uid] = cur.c;
      }
      setCursors(all);
      setRipples(next);
    });
  }, [roomId]);

  const others = Object.entries(cursors).filter(
    ([uid, cur]) => uid !== playerId && !cur.h && players[uid] && Number.isFinite(cur.x) && Number.isFinite(cur.y),
  );
  if (others.length === 0) return null;
  const scale = 1 / (zoom || 1);

  return (
    <ViewportPortal>
      {others.map(([uid, cur]) => {
        const color = playerColorMap[uid] ?? '#64748b';
        const ripple = ripples[uid];
        return (
          <div
            key={uid}
            className="live-cursor"
            data-testid="live-cursor"
            style={{ transform: `translate(${cur.x}px, ${cur.y}px)` }}
          >
            <div style={{ transform: `scale(${scale})`, transformOrigin: '0 0' }}>
              {ripple !== undefined && (
                <span key={ripple} className="live-cursor-ripple" style={{ borderColor: color }} />
              )}
              <svg width="22" height="22" viewBox="0 0 22 22" style={{ display: 'block' }} aria-hidden>
                <path
                  d="M2 2 L2 18 L6.5 13.8 L9.6 20.5 L12.6 19.2 L9.6 12.6 L16 12.6 Z"
                  fill={color}
                  stroke="#fff"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
              </svg>
              <span className="live-cursor-label" style={{ background: color }}>
                {players[uid].name}
              </span>
            </div>
          </div>
        );
      })}
    </ViewportPortal>
  );
}
