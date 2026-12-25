# Word Bridge as a Discord Activity — setup

Word Bridge can be launched from the Activities (rocket) button in a Discord voice channel
or chat. Everyone in the same Activity lands in the same room, signed in with their Discord
name and avatar. The normal website is unchanged: the Discord code only runs when Discord
opens the page (`?frame_id=…&instance_id=…&platform=…`).

How it works: `src/main.tsx` → `src/discord/boot.ts` (URL proxy patch, Discord sign-in) →
`src/discord/instanceRoom.ts` (one room per Activity instance) → the app.
Token exchange: `worker/discord-token` (Cloudflare Worker, holds the client secret).

> **The client secret never goes into git, `.env`, the game build or chat.**
> It only goes into the Worker with `wrangler secret put`.

Steps are done in this order: 1 → 2 → 3 → 4 → 5 → 6.

---

## 1. Create the Discord application

1. Open https://discord.com/developers/applications and log in.
2. Click **New Application** (top right) → name: `Word Bridge` → tick the terms box → **Create**.
3. **General Information**: upload the icon (`public/icons/` or `store-assets/`), add a
   description, and set **Privacy Policy URL** =
   `https://wordbridgemultiplayer.thaidongdee.com/privacy.html` → **Save Changes**.
4. Left menu **OAuth2**:
   - Copy **Client ID** (public; used in steps 2 and 3).
   - Under **Client Secret** click **Reset Secret** → confirm → **Copy**. Keep it only until
     step 2 (it is shown once; resetting again makes a new one and the old one stops working).
   - **Redirects** → **Add Redirect** → `https://127.0.0.1` → **Save Changes**
     (Discord requires one redirect even though Activities don't use it).

## 2. Deploy the token Worker (Cloudflare, free plan)

On a computer with Node.js:

```bash
cd worker/discord-token
npx wrangler login
npx wrangler deploy --var DISCORD_CLIENT_ID:<Client ID from step 1>
npx wrangler secret put DISCORD_CLIENT_SECRET   # paste the secret when asked
```

`wrangler deploy` prints the Worker URL, e.g.
`https://wordbridge-discord-token.<your-subdomain>.workers.dev`. Check it:

```bash
curl https://wordbridge-discord-token.<your-subdomain>.workers.dev/health
```

It must answer `{"ok":true,"configured":true}`.

## 3. Put the Client ID into the game build

GitHub → repo **Settings** → **Secrets and variables** → **Actions** → tab **Variables** →
**New repository variable** → Name `VITE_DISCORD_CLIENT_ID`, Value = Client ID → **Add variable**.
(A variable, not a secret: the Client ID is public.) The next deploy of `main` includes it.
For local builds put it in `.env`.

## 4. Turn on Activities and set the URL mappings

Developer Portal → your app:

1. Left menu **Activities** → **Settings** → turn on **Enable Activities**. Under
   **Supported Platforms** tick Web, iOS and Android. Orientation: leave unlocked.
   Save.
2. **Activities** → **URL Mappings**. Set **Root Mapping**: prefix `/`, target
   `wordbridgemultiplayer.thaidongdee.com`. Then **Add Another URL Mapping** for each row
   below (target without `https://`):

   | Prefix | Target |
   |---|---|
   | `/api` | `wordbridge-discord-token.<your-subdomain>.workers.dev` (from step 2) |
   | `/fb/{subdomain}` | `{subdomain}.firebaseio.com` |
   | `/googleapis/{subdomain}` | `{subdomain}.googleapis.com` |
   | `/datamuse` | `api.datamuse.com` |
   | `/dictapi` | `api.dictionaryapi.dev` |
   | `/wikipedia` | `en.wikipedia.org` |
   | `/wikimedia` | `upload.wikimedia.org` |
   | `/ipify` | `api.ipify.org` |
   | `/hf` | `huggingface.co` |
   | `/jsdelivr` | `cdn.jsdelivr.net` |
   | `/discordcdn` | `cdn.discordapp.com` |

   The list must match `src/discord/mappings.ts`. **Save Changes**.
3. **Installation** (left menu): under **Installation Contexts** tick **Guild Install** and
   **User Install** → Save.

## 5. Firebase

1. Publish the new rules: Firebase console → **Realtime Database** → **Rules** → paste
   `database.rules.json` → **Publish** (adds `discordInstances`; publish after the client
   with the Discord code is live or at the same time — the web game doesn't use the path).
2. If the browser API key is restricted: Google Cloud console → **APIs & Services** →
   **Credentials** → the "Browser key" → if **Website restrictions** are set, add
   `https://*.discordsays.com/*` → Save. (If it says "None", skip.)

## 6. Try it

1. Merge and deploy (or test with a build that has the Client ID).
2. In Discord join a voice channel in a server with **fewer than 25 members**, click the
   **rocket / Activities** button → your app (under "Development" / your apps) → **Start**.
3. First time: Discord asks to authorize Word Bridge → **Authorize**.
4. Friends in the same channel click **Join Activity** → same room.
5. Friends who are not on the app's team: Developer Portal → **App Testers** → invite them by
   username (they accept the invite) — until the app is verified only the team and testers can
   open it.

## Limits

- Free: Discord charges nothing for Activities; Cloudflare Workers free plan = 100,000
  requests a day (one per sign-in).
- Before verification: only you, the app's team and App Testers can open it, and only in
  servers under 25 members and in DMs. To open it to everyone: Developer Portal → **App
  Verification** (needs the Privacy Policy URL, a Terms of Service URL — not written yet —
  and 2FA on your account), then opt in to discovery.

## Local testing

- Mock Discord (no portal or Worker): `npm run dev` (or with emulators: `firebase emulators:start
  --only database,auth --project word-bridge-multiplayer` + `VITE_USE_EMULATORS=1 npx vite`), then open
  `http://localhost:5173/?frame_id=x&instance_id=test1&platform=desktop&discord_mock=Alice`
  and in a second **private/other browser** window the same URL with `discord_mock=Bob`.
  Both land in the same room. Another `instance_id` = another room. Dev builds only.
- Real Discord against your machine: Discord's guide "Local development" (cloudflared tunnel
  → set the Root Mapping to the tunnel host temporarily).
