import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { gemx, pythonOf } from './gemx.mjs'

export const CHARACTER = 'public/avatar/character.glb', MOVE = 'public/avatar/moves/landscape.glb'

/** A Python that has numpy: GEM-X's, the computer's own, or one that uv brings along for this. */
function python() {
  const has = (cmd, args) => spawnSync(cmd, [...args, '-c', 'import numpy'], { stdio: 'ignore' }).status === 0
  const found = [[pythonOf(gemx()), []], ['python', []], ['python3', []], ['uv', ['run', '--no-project', '--quiet', '--with', 'numpy', 'python']]].find(([cmd, args]) => (cmd.includes('.venv') ? existsSync(cmd) : true) && has(cmd, args))
  if (!found) throw new Error('This needs Python with numpy: install Python and run `pip install numpy`, or install uv (docs.astral.sh/uv).')
  return found
}

/** Puts a tracked movement on the character (retarget.py); returns how many seconds it lasts. */
export function rig(track) {
  const [cmd, args] = python()
  const { status } = spawnSync(cmd, [...args, 'tools/mocap/retarget.py', track, CHARACTER, MOVE], { stdio: 'inherit' })
  if (status) throw new Error('The movement could not be put on the character.')
  const file = readFileSync(MOVE), { accessors, animations: [clip] } = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)))
  return accessors[clip.samplers[0].input].max[0]
}

export const setCut = cut => writeFileSync('src/cut.js', `/** The movement in the film and the part of it that is shown, in seconds of the recording. Written by \`npm run mocap\`. */
export const CUT = { track: '${cut.track.replaceAll("'", "\\'")}', from: ${cut.from}, until: ${cut.until} }
`)
