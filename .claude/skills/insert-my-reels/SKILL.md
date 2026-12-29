---
name: insert-my-reels
description: Puts the user's films and pictures on the cloth tiles in front of the scene, each in its true aspect ratio. Use when the user wants to insert, change, reorder, enlarge or remove reels, clips, videos or tiles, or to check their aspect ratio.
---

# Insert my reels

1. **The files.** Copy them into `reels/` (never move the user's originals), or use their folder as it is: `npm run reels -- FOLDER`. If the user has an order in mind, make folders for it, such
   as `reels/1-front`, `reels/2-middle`, `reels/3-back`: the first hangs in front and leaves first. Up to eight.
2. **Check the shapes first:**

       npm run reels -- --check

   It lists each file with the aspect ratio it is meant to be seen in, and notes phone videos stored on their side and films stored squeezed. If a shape surprises you, look at a frame of the
   film. Files that can't be read are named; tell the user.
3. **Wishes about single clips** go into `reels/details.json`, by file name: `big`, `clear`, `near`, `from`, `seconds`, `start` (explained at the top of `tools/reel/works.mjs`). A clip the user wants to be
   noticed: `{ "big": 1.4, "clear": true }`.
4. **Make the tiles:** `npm run reels`. It makes a copy of each in exactly its own shape, stops at one that came out differently, and finds the places. To change one clip and leave the
   others where they are: `npm run reels -- --keep`.
5. **Look at it:** `node tools/reel/film.mjs renders/tiles.png --at 1.2 --labels 1` shows the tiles with their numbers. Check that no tile is stretched and that the clips the user cares about can be
   seen. Then show the user the page (`npm run dev`).
6. If the film is rendered already, only `npm run showreel` is needed, not the film again.
