# Word Bridge Multiplayer — spec

Living source of truth for current state and decisions. Game rules: `GAME_RULES.md`.

## Word similarity (auto-bridge)

When a word is added, it is scored against every node on the canvas; pairs scoring
`>= AUTO_BRIDGE_THRESHOLD` (0.15) get an edge automatically. Players cannot draw
edges by hand (`nodesConnectable={false}`).

Score = `max(datamuse, embedding)` — `src/utils/semanticSimilarity.ts`

| Source | How | Notes |
|---|---|---|
| Embedding | `Xenova/all-MiniLM-L6-v2` (q8, ~23MB) via `@huggingface/transformers` in the browser — `src/utils/embeddingSimilarity.ts` | Cosine is mapped so `EMBEDDING_RELATED_COSINE` (0.45) == 0.15. Model files come from huggingface.co, ONNX wasm from cdn.jsdelivr.net; both cached by the browser after first load. Preloaded on GamePage mount. |
| Datamuse | `ml` + `rel_trg`, top 200 each, both directions | Binary in practice: a pair is in the top-200 list (high score) or scores 0. |

If the model fails to load, Datamuse alone is used (a warning is logged).

### Crowd-taught pairs (link voting)
- "🔗 Vote link" on the canvas → pick two words → "Vote to link".
- Vote stored at `pairVotes/{a|b}/voters/{voterKey}`; voterKey = public IP
  (fallback: player ID), so one network = one vote. `src/services/pairVotesService.ts`
- At `PAIR_VOTE_THRESHOLD` (3) distinct voters the pair is written to `learnedPairs/{a|b}`:
  linked immediately in the voter's room, and scored 1.0 (always bridged) in every game
  after (`useLearnedPairs` → `scorePair` in `useGameActions`).
- Not allowed: the two goal words, pairs already connected. Voting is open while playing
  and after the round ends (`won`, board viewed via "See the board"); a link added after
  the round doesn't change its score.
- Integrity is best-effort only: the database has no auth and open rules, so anyone with
  the client can write votes directly. Players on the same network count as one voter.
- Rules for `pairVotes` / `learnedPairs` (from `firebase.rules.json`) were published in the
  Firebase Console on 2026-10-17. Without them reads/writes get "Permission denied" and the
  UI shows "Could not save your vote".

### Decisions
- **2026-10-17 (later)** — embedding-only cutoff raised 0.35 → 0.45. On 1,500 random
  start-word pairs 11% reached 0.35 (dog–king 0.392, puppet–dog 0.418), so generic words
  like "rock"/"fire" finished ~20% of start pairs in one word. At 0.45: 1.5% of random pairs;
  on 80 sampled start pairs rock 15 → 1, fire 18 → 4, dark 11 → 0 one-word wins.
  Cost: embedding-only true pairs like coffee–morning (0.357) and war–dead (0.384) no longer
  auto-link — Datamuse or player votes must cover them. CSLS hubness correction and the
  bge-small / gte-small models were tried and separated related/unrelated no better.
- **2026-10-17** — ConceptNet removed: `api.conceptnet.io` returns 502. Embedding added
  because Datamuse alone gave 0 to obviously related pairs (sun–summer, war–dead,
  coffee–morning), so tuning the threshold had no effect.
- Calibration (2026-10-17, in-browser): 25 related pairs cosine 0.357–0.803,
  20 unrelated pairs 0.123–0.342. The margin at 0.35 is thin — re-calibrate with more
  pairs if false connections show up.

### Next steps
**Layer 3 — LLM judge: on hold** (decided 2026-10-17: let players use layers 1–2 first and
see whether related pairs are still missed often enough to justify the API cost).

Decisions already made for when it resumes:
- **Backend:** Cloudflare Worker holds the Claude API key (never in the client) and caches
  each pair's verdict in Workers KV, so a pair is asked at most once. Firebase Cloud
  Functions ruled out: the project is on the Spark plan and Functions need Blaze (billing).
- **When to ask:** only borderline pairs — final score roughly 0.08–0.15 (just under
  `AUTO_BRIDGE_THRESHOLD`). Clear yes/no pairs never call the API.

Still open:
- **Model:** Claude Opus 5.5 (~$2–5 per 1,000 new pairs) vs Claude Haiku 5.5
  (~$0.05–0.15 per 1,000 new pairs). Rough estimates, not measured.
- Abuse protection for a public Worker endpoint (per-IP rate limit, daily call cap) so the
  API bill can't be run up.
- Who owns the Cloudflare account and the Anthropic API key (set as a Worker secret by
  the owner, not committed).

## Rooms: public list, names, passwords
- **Main lobby** (`/rooms`, `RoomsPage` + `RoomList`; home page has "Go to main lobby"):
  live list from `roomIndex/{roomId}` — a public
  summary (name, host, player count, status, hasPassword, lastActiveAt) kept in sync by
  `syncRoomIndex` after every change to a room's players / status / name (create, join,
  leave, kick, start, restart, back to lobby, win; delete removes it). Waiting rooms first,
  then by recent activity; empty or >2h idle rooms hidden. A search box filters by room
  name, host name or room code (`filterRooms`, case-insensitive). `cleanOldRooms` also removes
  index entries of deleted or missing rooms. Rooms in progress can be joined as a spectator
  (including between rounds).
- **Room lobby → main lobby**: "Main lobby" (top-left of the room lobby) leaves the room —
  host passes to the next player, or the room closes after a confirm if you're alone — and
  opens `/rooms`. Visitors who aren't in the room just navigate.
- **Room name**: set by the host at creation (≤30 chars), default "<host>'s room" (follows
  the current host when no name was set).
- **Password** (optional, set at creation) is separate from the 6-char room code (which is
  only for finding the room). Stored as `passwordHash` = SHA-256(`passwordSalt`:password);
  `joinRoom` returns `password_required` / `wrong_password`. Asked on every join path (code,
  list, invite link, direct game link). Soft lock: rooms are readable and writable by
  anyone, so it only stops joining through the game UI.
- Lobby confirmations (Delete Room, leaving as the last player) use the in-page
  `ConfirmDialog`, not `window.confirm()` — in-app browsers / embedded previews never show
  native dialogs, so the button looked dead (2026-10-18). Delete Room → main lobby (`/rooms`).
- **Room settings** (host only; room lobby behind a gear at the card's top-right corner,
  collapsed by default (2026-10-18) + in-game drawer, `RoomSettings` →
  `updateRoomSettings`): rename (empty = default name), set a new password **without the old
  one** (the old one can't be shown — only its hash is stored), or remove the lock. Players
  already in the room stay; the password only applies to new joiners. A host who lost their
  identity (other device / cleared browser) can't recover — needs accounts.
- Requires the `roomIndex` rule (published 2026-10-17).
- **Accounts (Firebase Auth, 2026-10-19).** Everyone has an auth user: `AuthGate` signs
  guests in anonymously before the app touches the database; `playerId` = auth uid
  (`currentUid()` in `createRoom` / `joinRoom`). `/signup` + `/login` (`AuthPage`): Google,
  Facebook (popup) and email + password (+ reset email). A guest who signs up is *linked*
  (same uid → keeps their rooms); logging in to an existing account switches uid, and a
  saved room identity that isn't the current uid is dropped (rejoin). Member name lives in
  `users/{uid}` ({name, createdAt}); `AccountButtons` shows it. Phone sign-in not built.
  If anonymous sign-in fails (provider off / offline) the app runs without auth — works only
  while the database rules are open. Popups fail in some in-app browsers (error says so).
- **Profile settings (`/profile`, `ProfilePage`, 2026-10-19):** members change display name,
  picture (resized in the browser to a 128 px JPEG data URL, `utils/avatar.ts`, stored in
  `users/{uid}/photo` — no Firebase Storage/billing; rules cap it at 60 000 chars and
  `data:image/`), password (email accounts only; re-checks the current one), and delete the
  account (`deleteMyData`; on `auth/requires-recent-login` asks for the password or the
  Google/Facebook popup, then retries). Header chip shows the avatar and links here. Guests see
  a sign-up prompt. In rooms (2026-10-19): `createRoom` / `joinRoom` copy the member's photo into
  `rooms/{id}/players/{uid}/photo`, so others see it without reading `users/` (private); a new or
  removed picture is pushed to the rooms they're sitting in. Shown in `PlayerList` (ringed in the
  board colour) and next to chat messages; guests keep the colour dot.
- **Privacy & data deletion (2026-10-19):** static `public/privacy.html` and
  `public/data-deletion.html` (EN + TH, no JS needed — Meta's checker can read them), linked from
  Home and the auth pages (`PolicyLinks`). In-app `/delete-data` (`DeleteDataPage` →
  `deleteMyData()`): removes `users/{uid}`, the player's link votes (matched by `playerId`), their
  seat in every room, then the auth user (members may need a fresh login:
  `auth/requires-recent-login`), and continues as a new guest. Keep the policy in step with the
  code: it lists ipify (IP stored with room seats + vote keys), Datamuse / dictionaryapi.dev /
  Wikipedia (words), Hugging Face (model download, runs locally), room expiry times, and the
  contact email (owner's Gmail). Meta URLs: `…/privacy.html` and `…/data-deletion.html`.
- **Database rules** live in `database.rules.json` (repo is the source; publish via the
  console). Signed-in users only; room members edit their room, outsiders may only add/remove
  themselves (`players/{uid}`), host-only delete (or empty / stale rooms), no host takeover,
  chat as yourself, own `users/{uid}` only, `stats/totalPlayers` +1 only. Tests:
  `npm run test:rules` (Firebase Database emulator; needs Java — a Temurin 21 JRE is in
  `~/.local/jdk-21*-jre` on the dev Mac, set `JAVA_HOME`). Full-app check:
  `firebase emulators:start --only database,auth --project word-bridge-multiplayer` +
  `VITE_USE_EMULATORS=1 npx vite`. Backup of the old open rules: see PR #29 description.
- **Rollout order matters:** (1) enable Anonymous / Email / Google (and Facebook) in
  Firebase Auth + add `jitrudeedongdee.github.io` to authorized domains, (2) deploy this
  client, (3) only then publish the new rules (an old client without auth would be locked
  out). Rooms in progress at the switch use old random ids → those players rejoin once.
- **Custom domain (2026-10-19):** https://wordbridgemultiplayer.thaidongdee.com — Cloudflare CNAME
  `wordbridgemultiplayer` → `jitrudeedongdee.github.io` (**DNS only**, so GitHub can issue the HTTPS
  cert), `public/CNAME`, Vite `base: '/'`, added to Firebase authorized domains. The old
  github.io/Word_Bridge_Multiplayer URLs redirect. thaidongdee.com's other records (site on
  Pages, Brevo mail) were not touched.
- **Rollout done 2026-10-19:** Auth providers on (Anonymous, Email/Password, Google, Facebook);
  authorized domain `jitrudeedongdee.github.io` added; Google consent screen name "Word Bridge",
  support email = the owner's Gmail. New rules published after the client was live, then checked
  on production: unauthenticated REST read/write → Permission denied; two-player game passes.
  Facebook: Meta app "Word Bridge" (App ID 1903973970770098, Facebook Login use case, `email`
  permission, redirect URI `https://word-bridge-multiplayer.firebaseapp.com/__/auth/handler`).
  It is still in **development mode** — only app roles can log in with Facebook. The button is
  disabled with a "Soon" badge (`FACEBOOK_LOGIN_ENABLED = false` in `AuthPage.tsx`, 2026-10-19);
  flip it once the app is Live (needs Meta business verification — documents pending). To open it to
  everyone: publish the Meta app (needs a privacy policy URL + data deletion URL, maybe business
  verification). Linking a guest to Facebook keeps the guest's name (Facebook's name isn't copied).

## Leaderboard (main lobby, 2026-10-19)
- **Crowns** = rounds won across all rooms: the top scorer(s) of a round (ties share). The
  room's `winnerId` is the *host* that detected the win, so it is not used for crowns.
- Ranked by crowns, then total round points (shown smaller). Tabs: this week (Monday 00:00
  ICT), this month (1st, ICT), all time. Guests count (their anonymous uid). Every round counts
  (solo rooms too — owner's choice; easy to farm).
- `markRoomWon` → `logRound` writes `winLog/{roomId}_{startedAt}` once: `{roomId, at, scores,
  names, crowns}`. Rules: only a member of that room, only once, `at` within ±10 min of now,
  scores 0–100, crowns only for players with a score. Client-side aggregation (`utils/leaderboard.ts`)
  over up to 5 000 newest rounds — move to a Cloud Function if it grows.
- `publicProfiles/{uid}` `{name, photo}` (readable by signed-in users; `users/` stays private),
  synced on sign-up, member sign-in and profile edits; the board uses it for pictures.
- Main lobby layout (2026-11-12): the board shows the **top 3** plus your own rank below a "…" when
  you are further down. Desktop: rooms left; leaderboard + player list share the right column and
  fill the screen height (the player list scrolls inside). Phone: tabs **Rooms / Leaderboard /
  Players**, one at a time, filling the screen. Empty state = vector "unbuilt bridge" + Create Room.

## Player list under the leaderboard (2026-11-12, branch `feature/player-presence-list`)
- Main lobby, under the leaderboard: **In a room / Online / Offline** (`PlayersPanel`, grouping in
  `utils/players.ts`). Offline = members (`publicProfiles`) not online; guests appear only while
  online (no lasting profile). Several tabs count once; a tab in a room wins. The room name links
  to join it. Offline shows 8, then "Show all". Nobody can hide their status (owner's choice);
  privacy policy says other players see name, online status and room (EN + TH).
- Presence now runs on **every page** (`PresenceTracker` in `App.tsx`, `usePresenceTracker`) — it
  used to exist only while the home page was open, so "online now" counted home-page visitors only.
  It re-creates the entry on reconnect (`.info/connected`). `presence/{sessionId}` gains
  `uid`, `name` (member: account name; guest: `playerName`), `member`, `roomId` (lobby / game /
  victory routes).
- Rules: presence `uid` must equal `auth.uid`; name ≤ 30, roomId ≤ 40, member boolean. Old
  clients (no uid) still pass and are left out of the list. Entries aren't locked to their first
  uid, because a tab keeps its entry when a guest signs in to another account.
- The panel reads all of `publicProfiles` live (photos ≤ 60 KB each) — fine for now; page it or
  drop photos from the list if members grow into the thousands.
- **Rollout:** deploy the client first, then publish `database.rules.json` (the new rules accept
  old clients too, so order is not critical).

## Chat report / block (2026-11-13, branch `feature/chat-report-block`)
- Needed for Google Play's user-generated-content policy. Each message from someone else has a "⋯"
  menu: **Report message** (reason: harassment / sexual / spam / other, "Also block" ticked by
  default) and **Block**. Blocked players' messages are hidden in every room; the chat shows
  "Messages from X are hidden (blocked) · Unblock".
- Data: `blocks/{uid}/{otherUid}` `{name, at}` — only the owner reads/writes it; "Delete my data"
  removes it. `reports/{pushId}` `{reporterId, reportedId, reportedName, roomId, messageId, text,
  sentAt, reason, at}` — players can only create (as themselves, not about themselves, once, `at`
  within 10 min); **nobody can read them from the app**. The owner reviews them in the Firebase
  console → Realtime Database → `reports`. No notification yet (an email on new reports would need
  a Cloud Function = Blaze plan).
- Code: `services/moderationService.ts`, `components/ReportDialog.tsx`, `ChatPanel.tsx`.
- Privacy policy (EN/TH) covers reports and block lists.
- **Rollout:** merge, then publish `database.rules.json` (new `blocks` + `reports` paths; until
  then reports/blocks fail with "Permission denied" because the root denies by default).

## Rooms keep going without the host (2026-10-20)
- **Leaving never closes a room.** The last player out only drops their seat (the room keeps its
  code, board and scores, and gets its default name saved). Empty rooms stay in the main lobby
  ("Empty — join to play") until the usual stale cleanup removes them (2 h idle / 24 h old /
  30 min after a win). The host can still Delete Room.
- **Acting host** (`utils/roomHost.ts` `activeHostId`): if `hostId` isn't seated, the
  longest-seated player (players before spectators) runs the room: win detection, host controls,
  approve/kick. `hostId` is unchanged (rules only let the host hand it over), so the real host gets
  the room back on rejoin (`joinRoom` sets `isHost` when `hostId` matches).
- Joining mid-round as a spectator only happens if someone is playing; in an abandoned room you play.
- **Next round starts by itself** 5 s after a win (`NEXT_ROUND_DELAY_MS`); anyone can press
  "Play Again" to skip. `startNextRound` claims `rooms/{id}/nextRound` `{round: gameState.startedAt,
  at}` in a transaction so only one client restarts; a claim older than 15 s is treated as abandoned
  and the others retry once.

## Analytics (GA4, 2026-10-19)
- Property "Word Bridge" (Analytics account a397322879 "Default Account for Firebase", owner
  jitrudee9723@gmail.com, Thailand time, THB), web stream for wordbridgemultiplayer.thaidongdee.com,
  Measurement ID `G-EFRD06ENBH` (hard-coded in `src/services/analytics.ts`; it is public).
  Property ID **559534131** (signed in as the owner's Gmail = `authuser=1` in the Chrome profile used).
- 2026-11-12: the Firebase auto-created property "word-bridge-multiplayer" (540826667, stream
  `G-QTSZ3WLBQ2`, never used by the code, no data) was moved to GA trash — restorable until ~2026-12-17.
  This also dropped its Firebase project link; the app doesn't use Firebase Analytics.
  Verified the same day: after accepting consent, `page_view`/`scroll` hits reach 559534131 Realtime.
- **Consent first (PDPA):** `ConsentBanner` asks once; gtag.js is not loaded and nothing is sent until
  "ยอมรับ". Choice in localStorage `wb-analytics-consent`; "Cookie settings" in `PolicyLinks` clears it
  so the banner returns. Google Signals and ad personalization off; ad consent stays denied.
- Only the production host reports (dev/emulators never do); `VITE_GA_FORCE=1` forces it for testing.
- Page views are sent by hand on route change (`PageViewTracker`), as `/lobby/:roomId` etc. — room
  codes never reach GA. Enhanced measurement's "page changes based on browser history" is **off** in
  the stream so it doesn't double-count.
- Events (counts/flags only — never words, chat text, names, emails, uids or room codes):
  `sign_up` / `login` {method: email|google|facebook}, `create_room` {has_password}, `join_room`
  {has_password, as_spectator}, `game_start`, `game_restart`, `round_end` {players, path_length}
  (sent by the client that detects the win), `add_word`, `vote_link` {learned}, `dict_lookup`,
  `chat_message`, `share_invite` {from: lobby|game}.
- Privacy policy has an "Analytics cookies" section (EN `#analytics`, TH `#analytics-th`).
- Privacy policy audited against what is stored (2026-10-20): uploaded profile picture, public
  profile, leaderboard rounds (`winLog`, kept; players can't edit them, so "Delete my data" doesn't
  remove them and the policy says to email for removal), rooms that stay open after leaving, the
  total-players counter. "Delete my data" now also removes `publicProfiles/{uid}`.
- GA data retention is still the default 2 months (Admin → Data retention can raise it to 14).

## PWA / Play Store (2026-11-13, branch `feature/pwa-play-store`)
- Plan: publish on Google Play as a **Trusted Web Activity** (Bubblewrap / PWABuilder) that opens
  the live site — Firebase Google/Facebook sign-in keep working (a plain WebView would block Google
  sign-in) and web deploys update the app without a new store release.
- Done (free part): `public/manifest.webmanifest` (standalone, theme #0284c7), icons in
  `public/icons/` (any + maskable, 192/512, made from the favicon art), `public/sw.js` + `offline.html`.
  The worker only serves the offline page for failed page loads and **caches nothing else**, so the
  `version.txt` update check and hashed chunks behave as before. Registered in production only.
- Verified in real Chrome: worker activates and controls the page; with the server down a page
  load shows the offline page. (The Claude in-app browser can't run service workers.)
- `.well-known/` is served: the deploy action already writes `.nojekyll` to gh-pages.
- Store graphics (not in git, `store-assets/` locally): 512 icon, 1024×500 feature graphic.
- **Still to do:** Play Console account ($25, owner), signing key → put its SHA-256 (and Play App
  Signing's) in `public/.well-known/assetlinks.json`, build the `.aab` with Bubblewrap, phone
  screenshots, data-safety form, content rating; chat needs **report / block** (Play UGC policy)
  or must be off in the app; new personal accounts need a 12-tester / 14-day closed test.

## SEO (2026-11-12, branch `feature/seo-basics`)
- Problem: the site was not in search results at all — empty `#root`, title "Word Bridge" only, no
  description, no robots.txt / sitemap, not registered in Google Search Console.
- `index.html`: longer title with "Multiplayer Word Chain Game" + Thai, meta description, canonical,
  Open Graph / Twitter card (`public/og-image.png`, 1200×630), JSON-LD `VideoGame`, and a plain-HTML
  copy of the home page inside `#root` (React replaces it on mount; crawlers and no-JS visitors see it).
- `public/robots.txt` (allow all + sitemap), `public/sitemap.xml` (`/` and `/privacy.html` only —
  game routes are `#hash` URLs, which Google doesn't index separately).
- GA `page_title` now reports the new long title instead of "Word Bridge".
- PR #41 merged and live 2026-11-12.
- **Google Search Console (2026-11-12):** Domain property `wordbridgemultiplayer.thaidongdee.com`
  under the owner's Gmail (same account as GA4). Ownership verified automatically through the domain
  name provider (an existing DNS record — don't remove it). `sitemap.xml` submitted → "Success",
  2 pages discovered. Home page inspected ("URL is not on Google") and indexing requested. Check back
  in a few days under Pages / URL inspection.
- "Word Bridge" alone competes with other games of the same name (CrazyGames etc.); people are more
  likely to find it with "word bridge multiplayer" or Thai keywords.

### SEO round 2 (2026-12-25, branch `feature/seo-google-index`, tuna WB-28)
- Problem: six weeks after Search Console, a `site:` search still finds nothing. Raw HTML was fine,
  but Google indexes the page **after running JS**: React replaced the plain-HTML copy in `#root` with
  the AuthGate spinner and then a menu of four buttons, so the rendered page had almost no text and
  no Thai at all.
- Fix: the "about / how to play" text (English + Thai, keywords เกมเชื่อมคำ / เกมต่อคำ / word
  association game) now lives in `<section id="about">` **outside** `#root`, so it survives React.
  `AboutVisibility` in `App.tsx` shows it only on `#/` (hidden in rooms, other pages and inside
  Discord; `main.tsx` also hides it at once in Discord). `#root` keeps only a small placeholder.
- Title / description / OG now lead with "Word Bridge Multiplayer" (the bare name is taken by other
  games) plus Thai. JSON-LD is a `@graph` of `WebSite` + `VideoGame`/`WebApplication`.
- `privacy.html` / `data-deletion.html` got canonicals, `offline.html` `noindex`, sitemap lists
  `data-deletion.html` and a `lastmod` for `/` (update it when the home text changes).
- Not done: separate Thai URL + hreflang (one bilingual page for now), `sameAs` links to the
  TikTok/Facebook/Discord profiles (add once the exact URLs are confirmed).

## Icons
UI uses `lucide-react` icons (no emoji or symbol glyphs in components); decorative icons are
`aria-hidden`, icon-only buttons have an `aria-label`.
- App icon / favicon (2026-10-19): `public/favicon.svg` (three linked word dots on the brand blue,
  replaced Vite's default logo), `public/apple-touch-icon.png` (180 px, full bleed), tab title
  "Word Bridge", `theme-color` #0284c7. The 1024 px PNG of the same design is the Meta app icon.
- Player counts include players who closed the tab without leaving (no disconnect cleanup).

## Game screen layout
- Canvas takes the full width. Players, scores and the edge score table live in a drawer
  (`GameSidebar`), opened from the header ("👥 Players & Scores" / ☰ on mobile).
- Bottom dock (`GamePage`), centered, max-width 36rem: add-word input (or the spectator
  "Watching / Join now" card) + 💬 chat button. Shown only while `status === 'playing'`.
  It follows the on-screen keyboard via `useKeyboardInset` (visualViewport).
- Chat pinned to the right edge on md+ screens (`ChatSidePanel`, 320 px, on by default,
  remembered per browser in `localStorage['wb-chat-pinned']`) so it's visible while playing;
  collapse → back to the icon below, whose popover has a pin button (2026-10-18).
  Mobile always uses the icon / sheet.
- Chat (`ChatDock`): icon with an unread badge (messages from others since the panel was
  last closed; history from before the page opened counts as read). Opens as a popover on
  desktop, a bottom sheet on mobile.
- Vote-link confirm panel sits top-center; MiniMap top-right (desktop only); zoom controls
  hidden on mobile (pinch zoom). `minZoom` 0.2 so both goal words fit on a phone.
- On-screen keyboard: the word dock / chat sheet sit above it via `visualViewport`
  (`useKeyboardInset`); `index.html` asks Chrome for `interactive-widget=resizes-content`.
  Some in-app browsers (Messenger on Android, reported 2026-10-18) draw the keyboard over the
  page without resizing anything, so nothing can be measured: when a text field is focused on
  a touch screen and neither viewport shrank after 500 ms, the dock and chat sheet move just
  under the header until the field loses focus.
- iOS (Safari + Messenger in-app, iPhone 14, reported 2026-12-23: input hidden behind the URL bar
  or off screen). Rules that keep the input reachable:
  - Text fields are 16px on touch screens (`index.css`, `pointer: coarse`); under 16px iOS zooms
    the page on focus and stays zoomed. Applies to fields using `text-xs` / `text-sm`.
  - `GamePage` is `h-dvh`, not `100vh`, so the page never scrolls.
  - Nothing scrolls the page to the word input; it is `position: fixed` and moved by the inset.
  - `useKeyboardInset` measures where `bottom: 0` really lands with a probe element instead of
    `window.innerHeight`, so the dock also clears the browser's bottom bar.
  - `ScrollReset` (`App.tsx`) scrolls to the top *before* the old page is removed: coming from a
    scrolled lobby, Safari left the bottom half of the dock unpainted until the next touch
    (seen in the iPhone 14 simulator; resetting after the game page mounts did not help).
  - The word suggestion list is a child of the input (above it, or below when the dock is under
    the header), so it follows the dock without measuring screen positions.
- Arrow keys pan the board (Shift = 3× step, 80 px base). Ignored while a field with text
  is focused or another handler used the key (suggestion list), so typing is unaffected.

## Scoring (competitive, v2 — `src/utils/scoring.ts`)
Points are awarded only when the round is won (`useWinDetection`, host's client).
- **Bridge** = every intermediate word on *any* shortest path from A to B (BFS distances
  from both ends: `dA[v] + dB[v] === length`). Longer detours don't count.
- **Pot** by bridge length (intermediate words): 1 → 10, 2 → 8, 3 → 6, 4 → 4, 5+ → 2.
  Split equally between the bridge words' owners (ties share one pot); rounded to 1 decimal.
- **Finisher +2**: `createdBy` of the newest edge on the bridge (the add-word or vote that
  completed it). Edges without `createdAt` (pre-v2) give no finisher bonus.
- **Creative +1** per bridge word with an auto link that Datamuse confirms
  (`edge.datamuse` ≥ 0.15) but whose final `edge.score` is < 0.30 — valid but not obvious.
  Embedding-only links never count (their weak range is mostly noise); vote links, learned
  pairs (1.0) and older edges without `datamuse` don't count either.
- No per-player word cap (a 5-word cap was tried and removed 2026-10-17 at the owner's request;
  only the 50-node room limit applies).
- **Ghost nodes** (bug found 2026-10-18 in a live room, 2JN383): a position write that landed
  after its node was deleted (a word rejected while dragged / relaid out) recreated it as a
  word-less `{x, y}`; `validateWord` then crashed on `n.word` and nobody could add words.
  Position writes now use a transaction that does nothing if the node is gone, and
  `dropGhostNodes` filters word-less nodes on every read (`subscribeRoom`, `fetchNodes`) and
  removes them from the room.
- Breakdown saved as `room.roundBreakdown` and shown on the victory screen. Firebase drops
  empty arrays, so its arrays may be missing when read back.
  The victory box lays every line out on one grid (icon | item · who | points, right-aligned)
  so bridge / finisher / creative rows line up (2026-10-17).
- Points accumulate per room across rounds (`room.scores`, rounded to 1 decimal).

Ideas not done: semantic "progress" scoring; moving win detection off the host's client
(if the host's tab is closed, a win isn't recorded).

## Known issues
- Fixed 2026-10-17: every page reload logged the player out of their room. The store's
  `get currentPlayer()` getter made zustand-persist hydration throw (silently), so the
  first write after load saved `playerId: null`. Test: `src/test/sessionStore.test.ts`.
- 📖 Dict mode definitions still come only from `api.dictionaryapi.dev`; while it is down
  they show "Definition not found." (word validation has a fallback, see below).

## Word validation & definitions (`src/services/dictionary.ts`)
`checkRealWord` and `lookupDefinition` (📖 Dict panel) share one lookup per word:
- Both sources are asked **in parallel**: `api.dictionaryapi.dev` (3s timeout; only JSON
  trusted — 200 found, 404 not found) and Datamuse (`/words?sp=<word>&md=dp`, 5s: exact
  spelling + a definition + not tagged `prop`). First source to find the word wins;
  not found only when no source found it and at least one answered.
- Results are cached per word (network failures aren't cached, so they can be retried).
- A source failing twice in a row is skipped for 5 minutes.

### Dict pictures (`src/services/wikiImage.ts`, `DictImage`)
- "🖼 Images" toggle inside the 📖 Dict panel, **on by default** (owner's choice,
  2026-10-17); a viewer who switches it off keeps that in their browser
  (`localStorage` `wb-dict-images`).
- When on, each card shows the thumbnail from the Wikipedia page summary API (no key,
  CORS) with an "‹Title› · Wikipedia" link as attribution. Disambiguation pages (e.g. "run")
  and pages without an image show nothing; lookups are cached per word, 4s timeout.
- **Pronunciation**: a speaker button next to each card's word (`SpeakButton`,
  `utils/speech.ts`) reads it aloud with the browser's `speechSynthesis` (en-US voice, rate
  0.9, cancels any speech in progress). Hidden when the browser has no speech synthesis.
  Synthetic voice — differs by device; iPhone silent mode can mute it.
- Images are not screened (no safe-search flag in the API). The image matches the
  word's main article, not necessarily the sense used in the game ("bank" → a bank).

## Adding a word (`handleAddWord`)
1. Instant: format / duplicate / room-size checks, then the node is written with
   `pending: true` (`placeNode`, id generated locally — no wait for the server ack).
   The input clears immediately; the node is shown faded and pulsing (no extra text, so
   it doesn't resize) and can't be deleted.
2. Background: dictionary check → if invalid the node (and any edges) is removed and the
   error floats above the input; if valid → autocomplete pool, scoring + edges (pending
   nodes of others are skipped), relayout, then `pending` is cleared.
- **2026-10-17 hotfix** — dictionaryapi.dev timed out on every request, so no word could
  be added and the game was unplayable.
- `npm run lint` has 9 pre-existing problems on `main`.

## Start word pairs
`pickWordPair` (`src/utils/wordPairs.ts`) picks only from the curated list: 405 pairs in 13
categories (90 hand-picked + 315 hand-written, kept if embedding cosine is 0.15–0.45 and no
word appears more than 3 times; calibrated 2026-10-17 — the original 90 have median 0.36).
Per room it avoids, in order of strictness: used pairs, any word from the last 10 rounds,
categories from the last 3 rounds; then falls back to any unused pair, then any pair.
- **2026-10-17** — stopped picking start words from `globalCustomWords`. That pool is every
  word players ever typed (31 words at the time, mostly bird/sky themed), so it always won
  over the curated list and the same words kept coming back. It also contained an ethnic
  slur ("gook"), which was deleted from the database. The pool still feeds autocomplete and
  has no profanity filter (decided not to add one for now).

## Discord Activity (2026-12-24, branch `feature/discord-activity`)
- Word Bridge can run as a **Discord Activity** (rocket / Activities button in a voice channel or
  chat). Setup and portal steps: `DISCORD_ACTIVITY.md`. Owner's choice: **Discord sign-in**
  (Discord name + avatar), not typed nicknames.
- **Only inside Discord** (`?frame_id&instance_id&platform` in the URL, `discord/runtime.ts`):
  `main.tsx` loads `discord/boot.ts` (+ the SDK, its own chunk) *before* the app, because
  Firebase keeps the `WebSocket` class from module load — `patchUrlMappings` (fetch / XHR /
  WebSocket / `src=`) must run first. The web build never downloads the SDK (checked in the
  prod build: entry + app chunks contain no SDK, service worker still registers).
- Sign-in: `authorize` (scope `identify`) → `POST /.proxy/api/token` → Cloudflare Worker
  `worker/discord-token` (holds the **client secret**, `wrangler secret put`; never in git or
  the build) → `authenticate`. Players stay Firebase anonymous guests; the Discord name
  becomes the player name and the avatar (via `/discordcdn`, resized to 128 px) the room photo.
- **One room per Activity instance**: `discordInstances/{sha256(instanceId)[0..32]}` =
  `{roomId, at}`. First player claims it in a transaction and creates the room with that code;
  others join (retrying "not found" ~4 s while the room is written); a player already seated goes
  straight back in (no spectator flip on reload); a link to a deleted room is replaced. Rule: read
  for signed-in users, write only if empty or the linked room is gone (4 rules tests).
- Inside Discord: Log in / Sign up hidden (popups don't work in the frame) — the account chip shows
  the Discord name; Invite opens Discord's invite dialog; no service worker; GA is already off
  there (`enabledHere()` is production-host only). Start-up problems show a dismissible notice
  and fall back to the normal home page.
- URL mappings (portal = `src/discord/mappings.ts` without `/.proxy`): Firebase uses
  `{subdomain}` placeholders for shard hosts. Unverified: whether Hugging Face's model redirect
  works through the proxy — if not, scoring falls back to Datamuse only (existing fallback).
- Gotcha found while testing: a Realtime Database transaction runs first on the local cache
  (`null` when nothing is listened to); an update function that aborts on `null` never sees the
  server value. Answer `null`/a value instead of aborting when the local value is unknown.
- Local test without Discord: dev build + `?frame_id=x&instance_id=<id>&platform=desktop&discord_mock=<name>`
  (`DiscordSDKMock`, dev only; mappings not applied). Verified with the emulators: two players
  share a room, reload keeps the seat, other instance = other room, deleted room replaced.
- **Not done yet (needs the owner):** Discord app in the Developer Portal, Worker deploy, repo
  variable `VITE_DISCORD_CLIENT_ID`, URL mappings, publish `database.rules.json`, test in real
  Discord. Before Discord verification only the team / App Testers can open it, in servers under
  25 members. Privacy policy should mention Discord name/avatar use before it goes public.

## Live cursors (2026-12-25, branch `feature/live-cursors`)

On the game board each player sees the other players' pointers in real time: an arrow in the
player's color with their name, and a ripple when they click. It is a party feature, so people
can point at words to each other.

- Data: `cursors/{roomId}/{uid}` = `{x, y, c, h?}`. It sits outside `rooms/{roomId}` on purpose:
  `subscribeRoom` re-reads the whole room on any change, and cursor moves must not trigger that.
  - `x`, `y`: board (flow) coordinates, so they line up for everyone whatever their pan or zoom.
  - `c`: click count. When it goes up, the others draw a ripple.
  - `h`: the mouse left the board.
- Sending: `src/components/LiveCursors.tsx` listens to pointer events on the React Flow pane and
  sends at most every `CURSOR_SEND_MS` (100 ms). It sends only while the pointer moves; a click
  is sent at once. `onDisconnect` removes the entry; leaving the game page clears it too.
- Drawing: `ViewportPortal`, counter-scaled by 1/zoom so the cursor keeps the same size, with a
  110 ms CSS transition so movement looks smooth. A player who is no longer in `room.players`
  is not drawn.
- Rules (`database.rules.json` → `cursors`):
  - write: only your own uid, and only while you are a player in that room (removing is always
    allowed)
  - fields: only `x`, `y`, `c`, `h`, with `|x|`, `|y|` ≤ 1e6
  - read: any signed-in user
  - 4 rules tests.
- Cost (Spark plan, 10 GB/month download): about 10 writes a second per moving player, and each
  write is downloaded by every other player in the room. A busy room of 5 is roughly 100 MB an
  hour. Lower `CURSOR_SEND_MS` traffic first if usage gets close to the limit.
- Verified 2026-12-25 with the emulators and two players (Discord mock):
  - Bob's cursor and name appear on Alice's board at the same board spot Bob clicked, with a
    ripple.
  - The cursor hides when Bob's mouse leaves the board and comes back when it returns.
  - Closing Bob's tab removes `cursors/…/bob` and his cursor disappears.
  - tsc pass, vitest 120/120, rules 27/27.
- Not done yet: publish the new `cursors` rule in the Firebase console when this ships.
  Without it, writes are refused and nobody sees cursors, but the game still works.
