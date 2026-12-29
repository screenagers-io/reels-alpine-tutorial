/**
 * From a fresh download to the running demo:   npm start
 * Installs what is needed the first time, starts the page and opens it in Chrome, where the film plays round and round.
 * It needs only Node.js and Chrome. Ctrl+C ends it.   CHROME: the browser's path, if it is not found by itself.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

process.chdir(join(dirname(fileURLToPath(import.meta.url)), '..'))
const [major, minor] = process.versions.node.split('.').map(Number)
if (major < 20 || (major === 20 && minor < 19)) { console.error(`This needs Node.js 20.19 or newer; here it is ${process.versions.node}. Get it from https://nodejs.org`); process.exit(1) }

if (!existsSync('node_modules/vite') || !existsSync('node_modules/three')) {
  console.log('The first time: getting what is needed, a minute or so...')
  const get = ['ci', '--no-audit', '--no-fund', '--loglevel=error'], npm = process.env.npm_execpath
  const { status } = npm ? spawnSync(process.execPath, [npm, ...get], { stdio: 'inherit' }) : spawnSync(`npm ${get.join(' ')}`, { stdio: 'inherit', shell: true })
  if (status !== 0) { console.error('That did not work: see above. Is there an internet connection?'); process.exit(1) }
}

const HOME = 'http://127.0.0.1:5199/'
const runs = await fetch(HOME, { signal: AbortSignal.timeout(20_000) }).then(r => r.text(), () => null)
if (runs !== null && !runs.includes('alpine meadow')) { console.error(`Another program uses ${HOME}. Close it, and start again.`); process.exit(1) }
let server = null
if (runs === null) {
  server = await (await import('vite')).createServer({ server: { port: 5199, strictPort: true }, logLevel: 'warn' })
  await server.listen()
}

const { default: puppeteer } = await import('puppeteer-core')
const chrome = [process.env.CHROME, (() => { try { return puppeteer.executablePath('chrome') } catch { return null } })()].find(p => p && existsSync(p))
// In a window with a profile of its own, for only a Chrome that starts anew can be told to use the strong graphics card.
if (chrome) spawn(chrome, [`--user-data-dir=${join(tmpdir(), 'showreel-demo')}`, '--force_high_performance_gpu', '--no-first-run', '--no-default-browser-check', '--window-size=1440,900', HOME], { detached: true, stdio: 'ignore' }).unref()
else console.log(`Chrome was not found. Open this in Chrome or Edge:`)
console.log(`
  ${HOME}

  It takes a minute or so to load, then the film plays round and round.
${existsSync('public/avatar/character.glb') ? '' : '  The wooden figure stands in for your character: see step 1 in the README.\n'}${server ? '  Ctrl+C ends it.' : '  It was running already.'}
`)
