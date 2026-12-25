import { X } from 'lucide-react';
import { useEffect, useLayoutEffect, useState } from 'react';
import { HashRouter, Routes, Route, useLocation } from 'react-router-dom';
import HomePage from './pages/HomePage';
import LobbyPage from './pages/LobbyPage';
import GamePage from './pages/GamePage';
import VictoryPage from './pages/VictoryPage';
import RoomsPage from './pages/RoomsPage';
import AuthPage from './pages/AuthPage';
import DeleteDataPage from './pages/DeleteDataPage';
import ProfilePage from './pages/ProfilePage';
import { useVersionCheck } from './hooks/useVersionCheck';
import AuthGate from './components/AuthGate';
import ConsentBanner from './components/ConsentBanner';
import { onConsentChange, trackPageView } from './services/analytics';
import { usePresenceTracker } from './hooks/usePresence';
import { useAuthStore } from './store/useAuthStore';
import { useGameStore } from './store/useGameStore';
import { roomIdFromPath } from './utils/players';
import { discordRuntime, isDiscordActivity } from './discord/runtime';

/**
 * "New version" notice: a small dismissible card under the header (on phones, below the
 * Vote link / Dict buttons). It used to be a full-width bar pinned to the bottom, which
 * covered the add-word dock.
 */
function UpdateBanner() {
  const updateAvailable = useVersionCheck();
  const [dismissed, setDismissed] = useState(false);
  if (!updateAvailable || dismissed) return null;
  return (
    <div className="fixed top-[9.5rem] md:top-[4.5rem] inset-x-4 z-50 flex justify-center pointer-events-none">
      <div
        role="status"
        className="pointer-events-auto flex items-center gap-3 max-w-md bg-brand-600 rounded-xl px-4 py-2 text-sm text-white shadow-lg"
      >
        <span>มีเวอร์ชันใหม่ — รีเฟรชหลังเล่นจบเพื่ออัปเดต</span>
        <button
          onClick={() => window.location.reload()}
          className="flex-shrink-0 rounded bg-white px-3 py-1 font-semibold text-brand-600 transition-colors hover:bg-brand-50"
        >
          รีเฟรช
        </button>
        <button
          onClick={() => setDismissed(true)}
          aria-label="Dismiss"
          className="flex-shrink-0 text-white/80 hover:text-white"
        >
          <X className="w-4 h-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** Discord Activity start-up problem (e.g. Discord sign-in declined); the game still works. */
function DiscordNotice() {
  const [message, setMessage] = useState(discordRuntime.warning);
  if (!message) return null;
  return (
    <div className="fixed top-3 inset-x-4 z-50 flex justify-center pointer-events-none">
      <div role="status" className="pointer-events-auto flex items-center gap-3 max-w-md bg-amber-500 rounded-xl px-4 py-2 text-sm text-white shadow-lg">
        <span>{message}</span>
        <button onClick={() => setMessage(null)} aria-label="Dismiss" className="flex-shrink-0 text-white/80 hover:text-white">
          <X className="w-4 h-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** Sends a GA page_view on every route change (and once consent is given on the current page). */
function PageViewTracker() {
  const { pathname } = useLocation();
  useEffect(() => {
    trackPageView(pathname);
    return onConsentChange(() => trackPageView(pathname));
  }, [pathname]);
  return null;
}

/**
 * Every page opens scrolled to the top. The reset runs in the cleanup, while the old page is
 * still in the document (so keep this before <Routes>): iOS Safari otherwise carries the old
 * offset into the game page, which doesn't scroll, and leaves the bottom of its word dock
 * unpainted until the next touch.
 */
function ScrollReset() {
  const { pathname } = useLocation();
  useLayoutEffect(() => () => window.scrollTo(0, 0), [pathname]);
  return null;
}

/**
 * The plain-HTML "about the game" text in index.html (#about, outside #root) is for search
 * engines and first-time visitors: keep it under the home screen only, never in a room, on
 * other pages, or inside Discord.
 */
function AboutVisibility() {
  const { pathname } = useLocation();
  useEffect(() => {
    const about = document.getElementById('about');
    if (about) about.hidden = pathname !== '/' || isDiscordActivity();
  }, [pathname]);
  return null;
}

/** Tells other players who is online and which room they are in (see the main lobby's player list). */
function PresenceTracker() {
  const { pathname } = useLocation();
  const user = useAuthStore((s) => s.user);
  const memberName = useAuthStore((s) => s.memberName);
  const guestName = useGameStore((s) => s.playerName);
  const member = Boolean(user && !user.isAnonymous);
  usePresenceTracker({
    uid: user?.uid ?? null,
    name: member ? memberName : guestName,
    member,
    roomId: roomIdFromPath(pathname),
  });
  return null;
}

export default function App() {
  return (
    <>
      <AuthGate>
      <HashRouter>
        <ScrollReset />
        <AboutVisibility />
        <PageViewTracker />
        <PresenceTracker />
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/rooms" element={<RoomsPage />} />
          <Route path="/login" element={<AuthPage key="login" mode="login" />} />
          <Route path="/signup" element={<AuthPage key="signup" mode="signup" />} />
          <Route path="/delete-data" element={<DeleteDataPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/join/:roomId" element={<HomePage />} />
          <Route path="/lobby/:roomId" element={<LobbyPage />} />
          <Route path="/game/:roomId" element={<GamePage />} />
          <Route path="/victory/:roomId" element={<VictoryPage />} />
        </Routes>
      </HashRouter>
      </AuthGate>
      <UpdateBanner />
      <DiscordNotice />
      <ConsentBanner />
    </>
  );
}
