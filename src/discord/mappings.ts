/**
 * Inside Discord the game runs on <app_id>.discordsays.com and the browser may only talk to
 * that host. Every outside host the game uses goes through Discord's proxy: the same list
 * must be entered in the Developer Portal → Activities → URL Mappings (prefix without the
 * leading "/.proxy", target without "https://"). See DISCORD_ACTIVITY.md.
 *
 * patchUrlMappings rewrites fetch / XHR / WebSocket / src= URLs that match a target to
 * /.proxy/<prefix>/… on the Discord host. `{subdomain}` stands for any one host label, needed
 * because Firebase sends the database connection on to a shard host (s-xxx.firebaseio.com).
 *
 * Not in this list (set up in the portal only):
 *   /     → wordbridgemultiplayer.thaidongdee.com   (the game itself)
 *   /api  → the token Worker (worker/discord-token)  (the client calls /.proxy/api/token directly)
 */
export interface UrlMapping {
  prefix: string;
  target: string;
}

export const DISCORD_URL_MAPPINGS: UrlMapping[] = [
  // Firebase Realtime Database (WebSocket + long-polling) and Firebase Auth
  { prefix: '/.proxy/fb/{subdomain}', target: '{subdomain}.firebaseio.com' },
  { prefix: '/.proxy/googleapis/{subdomain}', target: '{subdomain}.googleapis.com' },
  // Word scoring, dictionary and pictures
  { prefix: '/.proxy/datamuse', target: 'api.datamuse.com' },
  { prefix: '/.proxy/dictapi', target: 'api.dictionaryapi.dev' },
  { prefix: '/.proxy/wikipedia', target: 'en.wikipedia.org' },
  { prefix: '/.proxy/wikimedia', target: 'upload.wikimedia.org' },
  // Public IP (one vote per network, room seat)
  { prefix: '/.proxy/ipify', target: 'api.ipify.org' },
  // Embedding model (files + ONNX wasm). If Hugging Face redirects to a CDN the proxy can't
  // follow, the model fails to load and the game scores with Datamuse only (built-in fallback).
  { prefix: '/.proxy/hf', target: 'huggingface.co' },
  { prefix: '/.proxy/jsdelivr', target: 'cdn.jsdelivr.net' },
  // Discord avatars (copied into the room as a small data URL)
  { prefix: '/.proxy/discordcdn', target: 'cdn.discordapp.com' },
];
