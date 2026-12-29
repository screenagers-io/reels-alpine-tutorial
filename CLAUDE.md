# Reels Alpine Tutorial

A showreel scene in three.js on WebGPU: a character with the user's own tracked movement, alpine mountains, and the user's reels on cloth tiles in front.
People come here to make their own version, often without knowing 3D. Do the steps for them, in plain words. README.md explains each step in full.

| The user says something like | Do |
| --- | --- |
| "track my body", "rig the model based on my video" | the skill `track-my-body` |
| "insert my reels", "check the aspect ratio", "make this clip bigger" | the skill `insert-my-reels` |
| "use this character" | `npm run character -- FILE.fbx` (needs a Mixamo skeleton; also puts the current movement on it) |
| "run the demo", "show me" | `npm start`, in the background: installs what is missing, serves http://127.0.0.1:5199 and opens it in Chrome; a minute to load |
| "make a picture", "render my showreel" | `npm run still -- --at SECONDS`; `npm run film`, then `npm run showreel` |
| "other title, mountains, light, camera" | `src/shot.js`; try values in the address bar first. README, step 4 |

- `public/avatar/character.glb` is not in git. If it is missing, a wooden stand-in (`src/standin.js`) makes the movement; for a real one ask for an FBX and point to README step 1. Never commit it, or anything git ignores in `reels/` and `mocap/`.
- `npm run film` takes over half an hour of a busy graphics card. Show a still first, and ask before starting it.
- WebGPU may not start in a headless browser: the tools open a visible Chrome on purpose. One graphics job at a time.
- There are no automated tests. After a change, take a still and look at it.
- `src/cut.js` and `public/reel/*.json` are written by the tools; don't edit them by hand.
