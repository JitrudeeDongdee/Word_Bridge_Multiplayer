/**
 * Starts the game as a Discord Activity. Loaded only when the page runs inside Discord
 * (main.tsx), before the app and Firebase are loaded — Firebase keeps a reference to the
 * WebSocket class when its module loads, so the URL patch has to come first.
 *
 * Steps: patch outside URLs → SDK handshake → Discord sign-in (authorize → our token Worker
 * → authenticate) → Firebase guest sign-in → put everyone of this Activity instance in the
 * same room (./instanceRoom.ts) → the app opens straight on that room.
 */
import { DiscordSDK, DiscordSDKMock, patchUrlMappings } from '@discord/embedded-app-sdk';
import { DISCORD_URL_MAPPINGS } from './mappings';
import { discordRuntime, type DiscordPlayer } from './runtime';
import { resizeToAvatar } from '../utils/avatar';

const CLIENT_ID = import.meta.env.VITE_DISCORD_CLIENT_ID as string | undefined;
/** The game's own name limit (authService NAME_MAX); the database allows 30. */
const NAME_MAX = 20;

export interface DiscordBootResult {
  /** Hash route to open, e.g. "/lobby/ABC123"; null = normal home page */
  route: string | null;
  /** Shown on the home page when something failed (the game still works there) */
  warning: string | null;
}

function setStatus(text: string): void {
  const el = document.getElementById('root');
  if (!el) return;
  el.innerHTML = '';
  const box = document.createElement('div');
  box.style.cssText =
    'min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.75rem;font-family:system-ui,sans-serif;color:#0f172a;background:#f0f9ff';
  const title = document.createElement('div');
  title.textContent = 'Word Bridge';
  title.style.cssText = 'font-size:2rem;font-weight:800;color:#0284c7';
  const line = document.createElement('div');
  line.textContent = text;
  line.style.cssText = 'font-size:.95rem;color:#475569';
  box.append(title, line);
  el.append(box);
}

async function exchangeCode(code: string): Promise<string> {
  // /api is mapped in the Developer Portal to the token Worker, which holds the client secret
  const res = await fetch('/.proxy/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  if (!res.ok) throw new Error(`token exchange failed: ${res.status}`);
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new Error('token exchange returned no access_token');
  return data.access_token;
}

async function loadAvatar(userId: string, avatar: string | null | undefined): Promise<string | null> {
  if (!avatar) return null;
  try {
    // Goes through the /discordcdn mapping (fetch is patched)
    const res = await fetch(`https://cdn.discordapp.com/avatars/${userId}/${avatar}.png?size=128`);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await resizeToAvatar(new File([blob], 'avatar.png', { type: blob.type || 'image/png' }));
  } catch (e) {
    console.warn('Discord avatar not loaded', e);
    return null;
  }
}

type Sdk = DiscordSDK | DiscordSDKMock;

/** Discord never answered the handshake (page opened with Discord's query outside Discord). */
const READY_TIMEOUT_MS = 15000;

/**
 * Dev only: `npm run dev` + /?frame_id=x&instance_id=<any>&platform=desktop&discord_mock=<name>
 * fakes Discord (no portal app or Worker needed) to test the shared-room flow in several tabs.
 * Never part of a production build (import.meta.env.DEV is false there).
 */
function mockSdk(): DiscordSDKMock | null {
  if (!import.meta.env.DEV) return null;
  const params = new URLSearchParams(window.location.search);
  const mockName = params.get('discord_mock');
  if (!mockName) return null;
  const sdk = new DiscordSDKMock('mock-client', 'mock-guild', 'mock-channel', null);
  Object.defineProperty(sdk, 'instanceId', { value: params.get('instance_id') ?? 'mock-instance' });
  const id = `mock-${mockName}`;
  sdk._updateCommandMocks({
    authenticate: async () => ({
      access_token: 'mock',
      user: { id, username: mockName, discriminator: '0', avatar: null, global_name: mockName, public_flags: 0 },
      scopes: ['identify'],
      expires: new Date(Date.now() + 3600_000).toISOString(),
      application: { id: 'mock-client', name: 'Word Bridge (mock)', description: '', icon: null, rpc_origins: undefined },
    }),
    openInviteDialog: async () => { console.info('[discord mock] invite dialog opened'); return null; },
  });
  return sdk;
}

async function signInWithDiscord(sdk: Sdk): Promise<DiscordPlayer> {
  if (sdk instanceof DiscordSDKMock) {
    const { user } = await sdk.commands.authenticate({ access_token: 'mock' });
    return { id: user.id, name: (user.global_name ?? user.username).slice(0, NAME_MAX), photo: null };
  }
  const { code } = await sdk.commands.authorize({
    client_id: CLIENT_ID!,
    response_type: 'code',
    state: '',
    prompt: 'none',
    scope: ['identify'],
  });
  const accessToken = await exchangeCode(code);
  const { user } = await sdk.commands.authenticate({ access_token: accessToken });
  const name = (user.global_name || user.username || 'Player').trim().slice(0, NAME_MAX) || 'Player';
  return { id: user.id, name, photo: await loadAvatar(user.id, user.avatar) };
}

export async function bootDiscord(): Promise<DiscordBootResult> {
  const mock = mockSdk();
  // The mock runs on localhost, where there is no Discord proxy to send requests through
  if (!mock) patchUrlMappings(DISCORD_URL_MAPPINGS, { patchSrcAttributes: true });
  discordRuntime.active = true;
  setStatus('Connecting to Discord…');

  if (!CLIENT_ID && !mock) {
    console.error('VITE_DISCORD_CLIENT_ID is not set in this build');
    return { route: null, warning: 'Discord sign-in is not set up in this build — play with a nickname.' };
  }

  const sdk: Sdk = mock ?? new DiscordSDK(CLIENT_ID!);
  await Promise.race([
    sdk.ready(),
    new Promise((_, reject) => setTimeout(() => reject(new Error('Discord did not answer')), READY_TIMEOUT_MS)),
  ]);
  discordRuntime.instanceId = sdk.instanceId;
  discordRuntime.openInvite = async () => { await sdk.commands.openInviteDialog(); };

  let warning: string | null = null;
  try {
    setStatus('Signing in with Discord…');
    discordRuntime.player = await signInWithDiscord(sdk);
  } catch (e) {
    console.warn('Discord sign-in failed', e);
    warning = 'Could not sign in with Discord — play with a nickname.';
  }

  // Loaded only now: these modules pull in Firebase, which must start after the URL patch
  const { ensureSignedIn } = await import('../services/authService');
  setStatus('Joining your channel’s game…');
  const user = await ensureSignedIn();
  if (!user || !discordRuntime.player) return { route: null, warning };

  try {
    const { enterInstanceRoom } = await import('./instanceRoom');
    const route = await enterInstanceRoom(sdk.instanceId, discordRuntime.player);
    return { route, warning };
  } catch (e) {
    console.warn('Could not open the Activity room', e);
    return { route: null, warning: 'Could not open this channel’s room — create or join one below.' };
  }
}
