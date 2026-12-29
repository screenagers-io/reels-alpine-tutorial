import { CUT } from './cut.js'

/**
 * The shot, in one place. Metres and degrees. The figure stands at the origin; the camera looks along -Z.
 * Anything here can be tried from the address bar, e.g. ?azimuth=-50&aperture=0.02
 */
export const SHOT = {
  /** 'day-to-night': the light goes from one to the other during the film. Or 'day' or 'night' all through (light.js). */
  time: 'day-to-night',
  /** What stands in the middle at first, on the figure's chest: a year, a name; '' for nothing. */
  title: '2026',
  /** 1: on the page the film begins again after its end; 0: it holds its last moment. */
  loop: 1,
  /** When that begins and is done, in shares of the film: of its 20 s, from 5 s slowly to full night at 15 s. */
  duskFrom: 0.25,
  duskUntil: 0.75,
  /** Which way the mountains are turned: the bearing in the terrain data that sits behind the figure. */
  azimuth: -142.5,
  /** The meadow is a shelf this far above the valley, so its edge meets the far ranges, not the near slopes. */
  shelf: 95,
  /** 35 mm lens on a 16:9 frame (vertical angle). */
  fov: 32.3,
  /** Camera distance from the figure when the film begins and when it ends (a slow dolly in), height over the grass, and tilt up. */
  distance: 12.6,
  near: 8.5,
  /** 1: the camera makes that move; 0: it stands still where it starts. (The page has a tick box for it.) */
  zoom: 1,
  /** 1: the reel's tiles and the year in front of the scene on the page (reel.js); 0: the scene alone. A film of the scene never has them. */
  reel: 1,
  /** 1: the tiles are cloth and are pulled away to the sides (cloth.js); 0: flat, as before. (A tick box, too.) */
  cloth: 1,
  /** 1: each tile has a border and a label with its number and file (labels.js), for previews only. (A tick box, too.) */
  labels: 0,
  height: 0.62,
  tilt: 3.35,
  /** The lens opening's width, for the depth of field; focused on the figure. */
  aperture: 0.005,
  /** The sun: round from the view (+ right), and up. */
  sunRound: -78,
  sunUp: 36,
  /** Where the moon hangs in the night's picture, round and up. */
  moonRound: -4.2,
  moonUp: 16,
  /** Its own light, from there: an edge round the figure and a glow through the grass. */
  moonRim: 1.1,
  /** How wide the sun's disc is taken, for soft shadow edges (thin cloud in front of it). */
  sunSoft: 1.1,
  sun: 4.6,
  sky: 1.0,
  exposure: 1.1,
  /** Where the meadow ends (metres from the figure): its brow. Every blade up to it is drawn. */
  brow: 112,
  /** Grass height, 1 = 4 to 11 cm. */
  grass: 1,
  wind: 1,
  /** The figure: turned round from facing the camera, and what it does (see MOVES in figure.js). */
  yaw: 0,
  pose: 'landscape',
  /** The part of the recording that is the film, in seconds. `npm run mocap` sets it, in cut.js. */
  from: CUT.from,
  until: CUT.until,
  /**
   * How long the film is, in seconds: that part of the recording is played faster or slower to fit, and the camera, the light
   * and the reel go with it. Wind, blinks and the clips on the tiles keep their own pace. 0: as long as the recording, so the
   * figure moves as the person did. Sped up, it looks wrong at once.
   */
  length: 0,
}
export const filmLength = () => SHOT.length || SHOT.until - SHOT.from
/**
 * The full moon. `sun` is then its light: from the side and high, so the slopes are lit and keep their shape. The moon in
 * the picture hangs elsewhere, over the gap in the mountains: from there it would leave every slope we see in the dark.
 */
export const NIGHT = { sunRound: -64, sunUp: 34, sunSoft: 0.8, sun: 5, sky: 1.25 }
const asked = new URLSearchParams(location.search)
for (const [k, v] of asked) for (const of of [SHOT, NIGHT]) if (k in of) of[k] = typeof of[k] === 'number' ? Number(v) : v
