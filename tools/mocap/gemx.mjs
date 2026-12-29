import { join, resolve } from 'node:path'

/** Where GEM-X is: --gemx, or the variable GEMX, or beside this folder. */
export const gemx = (args = process.argv) => resolve(args.includes('--gemx') ? args[args.indexOf('--gemx') + 1] : process.env.GEMX ?? '../GEM-X')
export const pythonOf = dir => (process.platform === 'win32' ? join(dir, '.venv', 'Scripts', 'python.exe') : join(dir, '.venv', 'bin', 'python'))
