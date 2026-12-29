/**
 * For finding out which file is on which tile: a border and a label for each, in its project's colour, with its number, the
 * project and the file's name. Only for previews ("Labels" on the page, `?labels=1`, or `--labels 1` for a film). The numbers are
 * those that `npm run reels` lists.
 */
const COLOURS = ['#ffd400', '#00d1ff', '#ff5a4f', '#7dff5a', '#ff7ae0', '#ff9a1f', '#8f8bff', '#19e6b0', '#e1ff00', '#ff4f9a', '#5ab0ff', '#d6b28a', '#ffffff']
const FONT = 'system-ui, "Segoe UI", Arial, sans-serif'

/** One clear picture for each tile, in its shape, to be laid on it. */
export async function makeLabels(drape, works) {
  const names = await (await fetch('/reel/names.json')).json(), projects = [...new Set(names.map(n => n.project))]
  return works.map(({ ratio }, i) => {
    const { number, project, name, part } = names[i], colour = COLOURS[projects.indexOf(project) % COLOURS.length]
    const w = Math.round(Math.sqrt(400000 * ratio)), h = Math.round(w / ratio), u = Math.sqrt(w * h), c = new OffscreenCanvas(w, h), q = c.getContext('2d')
    /** Text as large as asked for, or as fits. */
    const write = (text, weight, size, x, y, room) => {
      q.font = `${weight} ${size}px ${FONT}`
      const wide = q.measureText(text).width
      if (wide > room) q.font = `${weight} ${size * room / wide}px ${FONT}`
      q.fillText(text, x, y)
      return Math.min(wide, room)
    }
    q.textBaseline = 'middle'
    q.strokeStyle = colour; q.lineWidth = 0.05 * u; q.strokeRect(0, 0, w, h)
    // Above, on the project's colour: the number at both ends, as another tile may cover one of them, and the project between.
    const top = 0.16 * u, pad = 0.04 * u, n = String(number).padStart(2, '0')
    q.fillStyle = colour; q.fillRect(0, 0, w, top)
    q.fillStyle = '#0b0b0b'
    const x = pad + write(n, 800, 0.16 * u, pad, top * 0.54, w * 0.3) + pad
    write(n, 800, 0.16 * u, w - x + pad, top * 0.54, w * 0.3)
    write(project, 700, 0.11 * u, x, top * 0.55, w - 2 * x)
    // Below, on black: the number once more, and the file.
    const foot = 0.11 * u
    q.fillStyle = 'rgba(0, 0, 0, 0.82)'; q.fillRect(0.025 * u, h - foot - 0.025 * u, w - 0.05 * u, foot)
    q.fillStyle = '#fff'; write(`${n}  ${name}${part ? ` (${part})` : ''}`, 600, 0.075 * u, pad, h - foot / 2 - 0.02 * u, w - 2 * pad)
    const p = drape.picture(w, h)
    drape.fill(p, c)
    return p
  })
}
