/**
 * Discord Activity state shared with the rest of the app.
 *
 * This file must stay tiny and must not import the Discord SDK: the normal web build imports
 * it from pages (invite button, account chip), and the SDK is only loaded when the game runs
 * inside Discord (see ./boot.ts, loaded dynamically from main.tsx).
 */

export interface DiscordPlayer {
  id: string;
  /** Display name (global name, else username), trimmed to the game's name limit */
  name: string;
  /** 128 px JPEG data URL of the Discord avatar, if the player has one */
  photo: string | null;
}

interface DiscordRuntime {
  /** True once the game was started inside a Discord Activity */
  active: boolean;
  /** Discord's id for this running Activity (shared by everyone in the voice channel / chat) */
  instanceId: string | null;
  /** The signed-in Discord user, or null if Discord sign-in failed or was declined */
  player: DiscordPlayer | null;
  /** Opens Discord's own invite dialog */
  openInvite: (() => Promise<void>) | null;
  /** Start-up problem to show once (Discord sign-in failed, …); the game still works */
  warning: string | null;
}

export const discordRuntime: DiscordRuntime = {
  active: false,
  instanceId: null,
  player: null,
  openInvite: null,
  warning: null,
};

/**
 * Discord loads an Activity with ?frame_id=…&instance_id=…&platform=… in its URL. HashRouter
 * only changes the hash, so the query stays for the whole visit (also after a reload).
 */
export function isDiscordActivity(): boolean {
  if (typeof window === 'undefined') return false;
  const p = new URLSearchParams(window.location.search);
  return p.has('frame_id') && p.has('instance_id') && p.has('platform');
}

/**
 * Invite button: inside Discord opens Discord's invite dialog (links to our site would open
 * outside Discord). Returns false when not in Discord, so the caller copies the web link.
 */
export function openDiscordInvite(): boolean {
  if (!discordRuntime.active || !discordRuntime.openInvite) return false;
  discordRuntime.openInvite().catch((e) => console.warn('Discord invite dialog failed', e));
  return true;
}
