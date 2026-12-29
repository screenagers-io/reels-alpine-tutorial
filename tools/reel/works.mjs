import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/**
 * What the tiles show: every film and picture in the folder `reels/` (or the one given to `npm run reels -- FOLDER`).
 *
 * Its folders are the layers, in the order of their names: what is in the first hangs in front and leaves first, what is in the last
 * hangs furthest back and stays longest. Up to eight. Files that lie loose in it are dealt out by their names, some five to a layer.
 * The placeholders count only as long as there is nothing else.
 *
 * To say more about a file, put a `details.json` into the folder, for instance { "my-clip.mp4": { "big": 1.5, "from": 2, "seconds": 8 } }:
 *   big       so many times as large as the others, and among the last of its layer to go
 *   clear     true: nothing covers it
 *   near      it hangs beside the figure, this far from the middle at most (the picture is 1 wide), such as 0.15
 *   from, seconds   only this part of a film, over and over
 *   start     the second of the film it is at when the reel begins (without it: somewhere)
 */
const FILM = /\.(mp4|mov|webm|m4v|mkv|avi)$/i, PICTURE = /\.(jpe?g|png|webp|hei[cf]|avif)$/i, MOST = 8
export const isFilm = file => FILM.test(file)
export const isPlaceholder = file => basename(file).startsWith('placeholder-')
const sorted = names => names.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
const files = folder => sorted(readdirSync(folder, { recursive: true }).map(f => join(folder, String(f)).replaceAll('\\', '/')).filter(f => FILM.test(f) || PICTURE.test(f)))

export function findWorks(folder = 'reels') {
  if (!existsSync(folder)) throw new Error(`There is no folder ${folder}`)
  const all = files(folder), own = all.filter(f => !isPlaceholder(f)), shown = own.length ? own : all
  if (!shown.length) throw new Error(`There are no films or pictures in ${folder}`)
  const notes = join(folder, 'details.json'), details = existsSync(notes) ? JSON.parse(readFileSync(notes, 'utf8')) : {}
  for (const name of Object.keys(details)) if (!shown.some(f => basename(f) === name)) console.log(`details.json names ${name}, which is not there`)
  const root = folder.replaceAll('\\', '/').replace(/\/+$/, ''), top = f => f.slice(root.length + 1).split('/').slice(0, -1)[0] ?? ''
  const folders = sorted([...new Set(shown.map(top))].filter(Boolean)), loose = shown.filter(f => !top(f)), each = Math.max(5, Math.ceil(loose.length / MOST))
  return shown.map((file) => {
    const layer = top(file) ? folders.indexOf(top(file)) + 1 : folders.length ? 1 : Math.floor(loose.indexOf(file) / each) + 1
    return { file, project: basename(dirname(file)), layer: Math.min(MOST, layer), ...details[basename(file)] }
  })
}
