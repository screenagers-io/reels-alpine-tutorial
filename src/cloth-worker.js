import { bake } from './cloth.js'

/** Plays tiles through beside the page, so that it stays quick: one at a time, as the page hands them out (see reel.js). */
onmessage = ({ data: { tile, i, length } }) => { const cloth = bake(tile, i, length); postMessage({ i, cloth }, [cloth.points.buffer, cloth.hand.buffer]) }
