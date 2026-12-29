/**
 * Makes the film's character out of an FBX with a Mixamo skeleton, and puts the film's movement on it.
 *   npm run character -- character.fbx [--height 1.83]
 * Needs Blender. BLENDER: its path, if it is not found by itself.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { CUT } from '../../src/cut.js'
import { CHARACTER, rig } from '../mocap/rig.mjs'

const [fbx, ...more] = process.argv.slice(2)
const stop = (why) => { console.error(why); process.exit(1) }
if (!fbx || !existsSync(fbx)) stop(fbx ? `There is no file ${fbx}` : 'Which character?   npm run character -- character.fbx')
const WINDOWS = 'C:/Program Files/Blender Foundation'
const blender = process.env.BLENDER ?? ['/Applications/Blender.app/Contents/MacOS/Blender', ...(existsSync(WINDOWS) ? readdirSync(WINDOWS).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map(v => join(WINDOWS, v, 'blender.exe')) : [])].find(p => existsSync(p)) ?? 'blender'
const { status, error } = spawnSync(blender, ['-b', '--factory-startup', '--python-exit-code', '1', '--python', 'tools/character/from_fbx.py', '--', fbx, CHARACTER, ...more], { stdio: 'inherit' })
if (error) stop('Blender was not found. Install it from blender.org, or set BLENDER to its path.')
if (status) stop('The character could not be converted: see above.')
rig(CUT.track)
console.log('\nSee it:   npm run dev')
