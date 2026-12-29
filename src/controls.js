/**
 * The bar under the picture: play, the scene's time, and the light. The light follows the scene until it is moved by hand;
 * "Follow the scene" gives it back. "Camera zoom" lets the camera move in, or keeps it still, and
 * "Reel" shows the tiles and the year in front, "Cloth" makes the tiles cloth or flat, "Labels" shows which file is on which, and
 * "Loop" begins the film again after its end. Space plays and holds, the arrow keys
 * step, Z is the zoom, R the reel, C the cloth, L the labels, O the loop, S saves a picture, H hides the bar.
 */
export function makeControls({ length, darkAt, onMoment, onLight, zoom, onZoom, reel, onReel, cloth, onCloth, labels, onLabels, loop, onLoop, onSave }) {
  const $ = id => document.getElementById(id)
  const bar = $('bar'), play = $('play'), scene = $('scene'), light = $('light'), follow = $('follow'), closer = $('zoom'), tiles = $('tiles'), fabric = $('cloth'), marks = $('labels'), again = $('loop'), clock = $('clock')
  const said = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
  scene.max = length.toFixed(2)
  // The scene's track wears the light it will have there.
  const DAY = [122, 178, 205], GOLD = [226, 160, 98], NIGHT = [38, 58, 98]
  const tone = (k) => { const [a, b, s] = k < 0.4 ? [DAY, GOLD, k / 0.4] : [GOLD, NIGHT, Math.min(1, (k - 0.4) / 0.3)]; return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * s))})` }
  const track = at => `linear-gradient(90deg, ${Array.from({ length: 25 }, (_, i) => `${tone(at(i / 24))} ${(i / 24 * 100).toFixed(1)}%`)})`
  scene.style.setProperty('--track', track(s => darkAt(s * length)))
  light.style.setProperty('--track', track(k => k))

  const state = {
    playing: false,
    set(on) {
      state.playing = on
      play.setAttribute('aria-label', on ? 'Hold' : 'Play')
      play.classList.toggle('on', on)
    },
    pause: () => state.set(false),
    /** Shows where the scene and its light are, unless a hand is on that slider. */
    show(t, dark) {
      scene.value = t
      clock.textContent = `${said(t)} / ${said(length)}`
      scene.setAttribute('aria-valuetext', `${said(t)} of ${said(length)}`)
      if (follow.checked) light.value = dark
      light.setAttribute('aria-valuetext', `${Math.round(light.value * 100)}% night`)
    },
  }
  const toggle = () => {
    if (!state.playing && scene.value >= length - 0.05) onMoment(0)
    state.set(!state.playing)
  }
  play.addEventListener('click', toggle)
  // Dragging holds the scene; it goes on from there if it was playing.
  let going = false
  scene.addEventListener('pointerdown', () => { going = state.playing; state.set(false) })
  for (const end of ['pointerup', 'pointercancel']) scene.addEventListener(end, () => { if (going) state.set(true); going = false })
  scene.addEventListener('input', () => onMoment(Number(scene.value)))
  light.addEventListener('input', () => { follow.checked = false; onLight(Number(light.value)) })
  follow.addEventListener('change', () => onLight(follow.checked ? null : Number(light.value)))
  closer.checked = zoom
  closer.addEventListener('change', () => onZoom(closer.checked))
  tiles.checked = reel
  tiles.addEventListener('change', () => { fabric.disabled = marks.disabled = !tiles.checked; onReel(tiles.checked) })
  fabric.checked = cloth; fabric.disabled = !reel
  fabric.addEventListener('change', () => onCloth(fabric.checked))
  marks.checked = labels; marks.disabled = !reel
  marks.addEventListener('change', () => onLabels(marks.checked))
  again.checked = loop
  again.addEventListener('change', () => onLoop(again.checked))
  // Ticked with the mouse, a box lets go of the keyboard again, so that Space still plays.
  for (const box of [follow, closer, tiles, fabric, marks, again]) box.parentElement.addEventListener('click', (e) => { if (e.detail) setTimeout(() => box.blur()) })
  $('save').addEventListener('click', onSave)
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.code === 'Space' && e.target.type !== 'checkbox') { e.preventDefault(); if (!e.repeat) toggle() }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.target.type !== 'range') { state.set(false); onMoment(Math.min(length, Math.max(0, Number(scene.value) + (e.key === 'ArrowLeft' ? -0.5 : 0.5)))) }
    if (e.key === 's') onSave()
    if (e.key === 'z') closer.click()
    if (e.key === 'r') tiles.click()
    if (e.key === 'c') fabric.click()
    if (e.key === 'l') marks.click()
    if (e.key === 'o') again.click()
    if (e.key === 'h') bar.classList.toggle('gone')
  })
  // A button keeps the focus after a click, and Space would then press it twice.
  play.addEventListener('keyup', (e) => { if (e.code === 'Space') e.preventDefault() })
  // While it plays and nobody touches anything, the bar steps back.
  let still
  const wake = () => { bar.classList.remove('quiet'); clearTimeout(still); still = setTimeout(() => { if (state.playing) bar.classList.add('quiet') }, 2500) }
  for (const e of ['pointermove', 'pointerdown', 'keydown', 'focusin']) addEventListener(e, wake)
  bar.hidden = false
  state.set(true)
  wake()
  return state
}
