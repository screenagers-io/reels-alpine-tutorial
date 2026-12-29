---
name: track-my-body
description: Turns a video of a person into the character's movement. Use when the user wants to track their body, do motion capture from a video, rig or animate the model from a recording, or show another part of a recording.
---

# Track my body and rig the model

1. **The video.** Ask for its path if there is none. Look at it with `ffprobe` and at two or three frames: one person, whole from head to feet, camera still. If the feet are cut
   off or the camera moves, say so and give the filming tips of README step 2 before spending twenty minutes on it.
2. **The character.** `public/avatar/character.glb` must be there; if not, do README step 1 first.
3. **The tracker.** If `npm run mocap` says that GEM-X is missing, tell the user that it needs an NVIDIA card with 6 GB or more and about 12 GB of disk, that its models come under the NVIDIA Open Model
   License, and ask before running `npm run mocap:setup`. With `-- --gemx DIR`, or the variable `GEMX`, it goes to another drive.
4. **Track and rig**, in the background, as it takes about 20 minutes for a minute of video:

       npm run mocap -- VIDEO --check

5. **Check it.** Take frames out of `renders/check.mp4` and compare the two bodies: same arms, same direction, feet on the floor. Read the printed lines too: `feet stand N times` should
   not be 0, and long times under `arm hidden` are guesses to warn about.
6. **The part to film.** It takes the last 20 seconds. Look for a stretch without walking to and from the camera, and set it, which takes seconds:

       npm run mocap -- mocap/NAME.npz --from A --until B

   If the length changed, run `npm run reels` after it.
7. Show the result: `npm run still -- --at 5`, or `npm run dev`.

The recording shows a person. Keep it and everything made from it on this computer: don't upload or commit it.
