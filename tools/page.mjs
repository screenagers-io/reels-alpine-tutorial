import { constants, setPriority, tmpdir } from 'node:os'
import { join } from 'node:path'
import puppeteer from 'puppeteer-core'

const HOME = 'http://127.0.0.1:5199'

/** The page the pictures are taken from: the one of `npm run dev` if it runs, or else one started for this. Returns what closes it. */
export async function serve() {
  if (await fetch(HOME, { signal: AbortSignal.timeout(20_000) }).then(r => r.ok, () => false)) return async () => {}
  const server = await (await import('vite')).createServer({ server: { port: 5199, strictPort: true, hmr: false }, logLevel: 'warn' })
  await server.listen()
  return () => server.close()
}

/**
 * A Chrome of its own, with its own profile. It is a window you can see, as WebGPU may not start without one: leave it open.
 * CHROME: the browser's path, if it is not found by itself. SHOWREEL_PROFILE: another folder for the profile.
 */
export async function openChrome({ size = '900,600' } = {}) {
  const browser = await puppeteer.launch({
    ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }),
    headless: false, defaultViewport: null, protocolTimeout: 0,
    userDataDir: process.env.SHOWREEL_PROFILE ?? join(tmpdir(), 'showreel-chrome'),
    args: [`--window-size=${size}`, '--window-position=40,40', '--force_high_performance_gpu', '--no-first-run', '--no-default-browser-check', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--mute-audio'],
  })
  try { setPriority(browser.process().pid, constants.priority.PRIORITY_BELOW_NORMAL) } catch {}
  return browser
}
