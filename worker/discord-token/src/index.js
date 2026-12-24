/**
 * Word Bridge — Discord Activity token exchange.
 *
 * The Activity gets a one-time OAuth2 `code` from Discord (sdk.commands.authorize) and posts
 * it here through Discord's proxy (/.proxy/api/token → this Worker, URL mapping "/api").
 * The Worker swaps it for an access token with the client secret, which never leaves here.
 *
 * Env: DISCORD_CLIENT_ID (var), DISCORD_CLIENT_SECRET (secret: `wrangler secret put`).
 */
const MAX_BODY = 1024;

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/health') return json(200, { ok: true, configured: Boolean(env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET) });
    if (request.method !== 'POST' || !url.pathname.endsWith('/token')) return json(404, { error: 'not_found' });
    if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET) return json(500, { error: 'not_configured' });

    const raw = await request.text();
    if (raw.length > MAX_BODY) return json(413, { error: 'too_large' });
    let code;
    try {
      code = JSON.parse(raw).code;
    } catch {
      return json(400, { error: 'bad_json' });
    }
    if (typeof code !== 'string' || !/^[A-Za-z0-9]{10,100}$/.test(code)) return json(400, { error: 'bad_code' });

    const res = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.DISCORD_CLIENT_ID,
        client_secret: env.DISCORD_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || typeof data.access_token !== 'string') {
      // Discord's error code only (e.g. invalid_grant) — never the secret or the token
      return json(400, { error: typeof data.error === 'string' ? data.error : 'exchange_failed' });
    }
    // Only the access token goes back: the game needs nothing else
    return json(200, { access_token: data.access_token });
  },
};
