import { discordRuntime, isDiscordActivity } from './discord/runtime'

/**
 * Entry point. On the web it just loads the app. Inside a Discord Activity it first runs the
 * Discord start-up (URL proxy patch, Discord sign-in, the channel's shared room) — that code
 * and the Discord SDK are a separate chunk the web version never downloads.
 */
async function start(): Promise<void> {
  if (isDiscordActivity()) {
    // The page's static "about" text (index.html #about) is for the website, not Discord
    const about = document.getElementById('about')
    if (about) about.hidden = true
    try {
      const { bootDiscord } = await import('./discord/boot')
      const { route, warning } = await bootDiscord()
      discordRuntime.warning = warning
      if (route) window.location.hash = `#${route}`
    } catch (e) {
      console.error('Discord Activity start-up failed', e)
      discordRuntime.warning = 'Could not connect to Discord — play with a nickname.'
    }
  }
  await import('./bootstrap')
}

void start()
