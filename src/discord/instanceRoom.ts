/**
 * Everyone in the same Discord Activity instance (same voice channel / chat launch) plays in
 * the same game room. `discordInstances/{key}` = {roomId, at} links the instance to a room;
 * key = SHA-256 of Discord's instanceId (ids may hold characters a database key can't).
 *
 * The first player claims the link in a transaction and creates the room; the others join it.
 * If the linked room is gone (deleted / cleaned up), the next player replaces the link.
 */
import { get, ref, runTransaction } from 'firebase/database';
import { db } from '../services/firebase';
import { createRoom, joinRoom } from '../services/roomService';
import { currentUid } from '../services/authService';
import { getPublicIP } from '../utils/network';
import { generateRoomCode } from '../utils/generateRoomCode';
import { useGameStore } from '../store/useGameStore';
import type { Room } from '../types';
import type { DiscordPlayer } from './runtime';

interface InstanceLink {
  roomId: string;
  at: number;
}

const JOIN_RETRIES = 6;
const JOIN_RETRY_MS = 700;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function instanceKey(instanceId: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(instanceId));
  return Array.from(new Uint8Array(digest).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

function routeFor(room: Room): string {
  return room.status === 'waiting' ? `/lobby/${room.id}` : `/game/${room.id}`;
}

/** Joins (or, for the first player, creates) the instance's room. Returns the route to open. */
export async function enterInstanceRoom(instanceId: string, player: DiscordPlayer): Promise<string> {
  const linkRef = ref(db, `discordInstances/${await instanceKey(instanceId)}`);
  const uid = currentUid();
  const ip = await getPublicIP();
  const { setIdentity, setRoom } = useGameStore.getState();

  for (let attempt = 0; attempt < 3; attempt++) {
    let roomId = ((await get(linkRef)).val() as InstanceLink | null)?.roomId;

    if (!roomId) {
      const candidate = generateRoomCode();
      const tx = await runTransaction(linkRef, (cur: InstanceLink | null) =>
        cur ? undefined : { roomId: candidate, at: Date.now() },
      );
      if (tx.committed) {
        const { room, playerId } = await createRoom(player.name, ip, { roomId: candidate });
        setIdentity(playerId, player.name);
        setRoom(room);
        return routeFor(room);
      }
      roomId = (tx.snapshot.val() as InstanceLink | null)?.roomId;
      if (!roomId) continue;
    }

    // Already seated (re-opened the Activity / reload): just go back in, keep the seat as is
    const existing = (await get(ref(db, `rooms/${roomId}`))).val() as Room | null;
    if (existing && uid && existing.players?.[uid]) {
      setIdentity(uid, existing.players[uid].name);
      setRoom(existing);
      return routeFor(existing);
    }

    // The first player may still be writing the room: retry "not found" for a few seconds
    for (let i = 0; i < JOIN_RETRIES; i++) {
      const result = await joinRoom(roomId, player.name, ip);
      if (result.ok) {
        setIdentity(result.playerId, player.name);
        setRoom(result.room);
        return routeFor(result.room);
      }
      // A host set a password: let the home page ask for it
      if (result.reason !== 'not_found') return `/join/${roomId}`;
      await sleep(JOIN_RETRY_MS);
    }

    // The linked room is gone: drop the link (only if nobody replaced it meanwhile) and retry
    // A transaction first runs on the local cache, which is null here: answer null (a no-op if
    // the server is empty too) rather than aborting, so it re-runs with the server's value.
    const stale = roomId;
    await runTransaction(linkRef, (cur: InstanceLink | null) =>
      cur === null || cur.roomId === stale ? null : undefined,
    );
  }
  throw new Error('could not create or join the instance room');
}
