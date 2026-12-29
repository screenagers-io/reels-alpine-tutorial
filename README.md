# Reels Alpine Tutorial

![The start of the film, with placeholders for your reels](docs/reels.jpg)

| Day | Dusk | Night |
| --- | --- | --- |
| ![Day](docs/day.jpg) | ![Dusk](docs/dusk.jpg) | ![Night](docs/night.jpg) |

Make a 20-second showreel in the browser: a character copies **your own movement** from an ordinary video, real mountains stand behind
it, day turns to night, and **your reels** hang in front on tiles of cloth that are pulled away one by one. Drawn with three.js on WebGPU.

## See it running

With [git](https://git-scm.com), [Node.js](https://nodejs.org) 20.19 or newer and Chrome installed, paste this one line into a terminal:

    git clone https://github.com/screenagers-io/reels-alpine-tutorial.git; cd reels-alpine-tutorial; npm start

It downloads everything, starts the page on your computer and opens it in Chrome, where the film plays round and round. The first time takes a few minutes. A wooden
figure stands in until you add a character. Ctrl+C in the terminal ends it; `npm start` in the folder starts it again.

If PowerShell says that running scripts is disabled, write `npm.cmd` instead of `npm`, here and below.

## The short way

| You want to | Command | Or tell [Claude Code](https://claude.com/claude-code) |
| --- | --- | --- |
| see the demo | `npm start` | "run the demo" |
| get a character | `npm run character -- character.fbx` | "use this character" |
| move it like you | `npm run mocap -- my-video.mp4` | "track my body and rig the model" |
| show your work | `npm run reels` | "insert my reels, check their aspect ratio" |
| look at it | `npm run dev` | "show me the page" |
| make the film | `npm run film`, then `npm run showreel` | "render my showreel" |

The right-hand column works because this repository tells Claude Code how to do each step ([CLAUDE.md](CLAUDE.md) and `.claude/skills/`). You don't
need it: the commands do the same. Other tools that read these files, such as Antigravity, can follow them too.

## What you need

### The computer

| | Minimum | Good |
| --- | --- | --- |
| **Graphics card** | NVIDIA GTX 16 or RTX 20 series or newer, with 6 GB | NVIDIA RTX 40 or 50 series, with 8 GB or more |
| **Processor** | Intel Core i5 or AMD Ryzen 5, 6 cores | Intel Core i7 or AMD Ryzen 7, 8 cores or more |
| **RAM** | 16 GB | 32 GB |
| **Free disk space** | 5 GB, or 20 GB with body tracking | the same, on an SSD |

Everything was made and tested on one laptop: RTX 5070 Ti (12 GB), Core Ultra 9 275HX, 32 GB of RAM, Windows 11. **The minimum is worked out from what was measured there, not
tried on a smaller computer:** body tracking took 4.3 GB of graphics memory and up to 10 GB of RAM, rendering the film in Full HD 1 GB and 2 GB. With a 6 GB card, close other programs
while it tracks. A slower card should make the same film, only more slowly.

Body tracking works **only with an NVIDIA graphics card**. AMD, Intel and Apple graphics may be able to show the page and render the film, but that was not tried.

### The programs

- [Node.js](https://nodejs.org) 20.19 or newer, Chrome and [ffmpeg](https://ffmpeg.org).
- [Blender](https://www.blender.org) (5.1 was used), once, to convert the character.
- Python with `numpy`, or [uv](https://docs.astral.sh/uv), to put the movement on the character.
- Only to track your own video: git and uv.

Then, once:

    npm install

## 1. The character

The character is not in this repository, as the Unreal mannequin belongs to Epic Games; until you add one, a wooden figure makes the movement. Get the mannequin, or
another one:

- The one in the pictures: ["Unreal engine character" by beaverbot22](https://sketchfab.com/3d-models/none-1b69d7d9669447a09ec7cae5c9e90a03) on Sketchfab. Download it in its
  original format (FBX) and unzip it.
- Any other character with a **Mixamo skeleton**. If yours has none, upload it to [mixamo.com](https://www.mixamo.com), let it be rigged there with all its
  fingers (Standard Skeleton, 65 bones), and download it as FBX with skin.

Then:

    npm run character -- path/to/character.fbx
    npm run dev

The first line converts it (1.83 m tall; `--height` for another size) and gives it the movement of the film. The second shows the page:
open http://127.0.0.1:5199 and wait, it takes a minute or so to load. Space plays, the arrow keys step, S saves a picture, and "Loop" begins the film again after its end. The long slider goes
through the film, the short one sets the time of day.

## 2. Track your body

> [!CAUTION]
> **Tracking your own video works only with an NVIDIA graphics card.** It uses NVIDIA's GEM-X, which needs CUDA: AMD, Intel and Apple graphics are not
> supported. Without an NVIDIA card, use the movement that is included, or track the video on a computer that has one and copy its `mocap/my-video.npz`
> over: `npm run mocap -- mocap/my-video.npz` puts it on the character without GEM-X.

The movement in the film was tracked from a phone video and is in the repository (`mocap/landscape-track.npz`), so you can skip this at first.

**Film yourself well.** Most of the quality comes from here:

- Put the camera on a tripod. It must not move, zoom or follow.
- One person, whole from head to feet, from the first frame to the last, on a flat floor. The feet must be seen: they tell where the body is.
- Film upright (9:16) in good light, with clothes that are not too loose.
- **Turn all the way round once.** This shows which way is up; without a full turn, a tilted camera makes the character lean.
- Stand side-on for a second or two as well. One camera hardly sees depth, and this corrects how far the body leans forward.
- Hold a real phone in your **right** hand: the character gets one there.
- Arms hidden behind the body are guessed. Keep such moments short.

**Then:**

    npm run mocap:setup                   # only once: gets the tracker, NVIDIA's GEM-X
    npm run mocap -- my-video.mp4

It follows your body, puts the movement on the character, and makes the last 20 seconds the film. The setup took 20 minutes here, and so did tracking a minute of
video; only the first 60 seconds are tracked unless you say otherwise (`--start`, `--duration`). For another part, in seconds of the video:

    npm run mocap -- mocap/my-video.npz --from 3 --until 23

With `--check` it also writes `renders/check.mp4`, your video and the character side by side. Your video and its tracking stay on your computer: git
ignores them.

<details>
<summary>What it does, so that it doesn't look like raw tracking</summary>

- Feet that stand are held still, and the body's quick movements are taken from them, not from the trembling distance.
- Joints that hardly move are smoothed more than quick ones.
- Arms the camera could not see go from where they were last seen to where they are next seen.
- The hand closes round the phone, and the wrist turns the screen toward the face. `GRIP`, `THUMB` and `PHONE` in `tools/mocap/retarget.py` fit the
  mannequin's hand; another hand may want other numbers.

Keep the real speed: sped up, the movement looks wrong at once.
</details>

## 3. Insert your reels

1. Put your films and pictures into `reels/`. Its folders are the layers: what is in the first hangs in front and leaves first, what is in the last stays
   longest. Name them as you like; they go by the alphabet. Files without a folder are dealt out by themselves.
2. Run:

       npm run reels

Every tile takes the **true shape of its clip**, upright, wide or square, and nothing is cut or stretched. The command lists each file with its aspect ratio, also
for phone videos that are stored on their side, and checks the copies it makes. To see only the list: `npm run reels -- --check`. The placeholders
disappear as soon as there is a file of yours.

To make a clip larger, keep it uncovered, or show only a part of it, add a `reels/details.json`:

    { "my-best.mp4": { "big": 1.5, "clear": true }, "long.mp4": { "from": 12, "seconds": 8 } }

All options are explained in `tools/reel/works.mjs`. Tick "Labels" on the page to see which file is on which tile. git ignores your files here too.

## 4. The alpine environment

Everything is in the repository already. This is where it comes from and what to change.

**Mountains** (`src/peaks.js`). Real terrain, the Kitzbühel Alps, at true size and distance, baked from public elevation data. The forest is planted tree by
tree. To bake it yourself you need Python with `numpy` and `pillow` (on Windows, use Git Bash):

    mkdir terrain && cd terrain
    curl -O https://elevation-tiles-prod.s3.amazonaws.com/skadi/N47/N47E011.hgt.gz
    curl -O https://elevation-tiles-prod.s3.amazonaws.com/skadi/N47/N47E012.hgt.gz
    gunzip *.gz
    curl -o cliff_side_diff.jpg https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/cliff_side/cliff_side_diff_1k.jpg
    curl -o cliff_side_nor.jpg https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/cliff_side/cliff_side_nor_gl_1k.jpg
    cd ..
    python tools/terrain/build_peaks.py terrain

For other mountains, change the tiles and the viewpoint at the top of that script. Then turn the range until its best side is behind the figure, right in the
address bar: `http://127.0.0.1:5199/?time=day&azimuth=-50`.

**Sky** (`src/sky.js`). Poly Haven's [Sunflowers (Pure Sky)](https://polyhaven.com/a/sunflowers_puresky): the small version lights the scene, and a sharp piece of the
16k one is what you see. For another sky, download both sizes and cut the piece out:

    ffmpeg -i sunflowers_puresky_16k.hdr -vf crop=5570:2184:0:1729 public/sky/clouds.hdr

Then set where the sun stands in it (`SUN_U`) and which part is behind the figure (`SKY`) in `src/sky.js`.

**Grass** (`src/meadow.js`). 24 different square metres of turf, modelled blade by blade and laid side by side up to 112 m, some 33 million blades. There is no
level of detail: the blade at the horizon is the same mesh as the one at the lens. That is why it looks real, and why it needs a strong card.

**Light and air** (`src/light.js`, `src/world.js`). Six moments from day to night, with a smooth way through them. Haze and low cloud between the ridges give the
mountains their size.

The settings that matter most are in `src/shot.js`. Any of them can be tried in the address bar, such as `?azimuth=-50&grass=1.3`:

| Setting | What it does |
| --- | --- |
| `time` | `day-to-night`, `day` or `night` |
| `loop` | `1`: on the page the film begins again after its end; `0`: it stops there |
| `title` | the year on the figure's chest at the start; any short text, or nothing |
| `duskFrom`, `duskUntil` | when it gets dark, in shares of the film |
| `azimuth` | which mountains stand behind the figure |
| `distance`, `near`, `height`, `tilt`, `fov` | the camera, and how close it comes |
| `aperture` | how blurred the distance is |
| `sunRound`, `sunUp`, `sun` | where the sun stands, and how strong it is |
| `grass`, `wind` | how tall the grass is, how much it moves |

What helped most: a sun from the side (from behind the camera the slopes go flat), a low camera so that the grass fills the foreground, and a night that is
lit like dawn, not black.

## 5. The render

A Chrome window opens by itself for each of these: leave it open.

    npm run still -- --at 9               # a picture first, at any second of the film: renders/still.png
    npm run film                          # the film: renders/film.mp4, and its frames in renders/film/
    npm run showreel                      # your reels laid over it: renders/showreel.mp4

Every frame is 32 drawings averaged, which gives real depth of field, motion blur and soft shadows. The 600 frames took about 35 minutes here and 2.4 GB. If it
stops, start it again: it carries on where it was. `--samples 64` is a little smoother and takes twice as long;
`npm run film -- --samples 4 --size 1280x720 --out renders/preview` is a quick look.

The reels are a layer of their own. After changing them run only `npm run showreel` again, never the film.

If Chrome or Blender is not found, set `CHROME` or `BLENDER` to its path.

## Licence and credits

The code is under the [MIT licence](LICENSE). The mountains, the phone, the character and a few other things come from others and keep their own terms:
see [CREDITS.md](CREDITS.md). If you publish a film with these mountains, its terrain credit line **must** be shown.
