# Unused code and functionality

Nothing has been removed. This is for you to decide on. Everything removed stays in the git history and can be brought back.

About 4,000 lines could go in all, from roughly 19,000.

## Decide first: the Capture room

It photographs the room from all sides so that a 3D picture of it can be built. It lives on a second branch, about 710 lines, and that branch is what your NAS image is built from.

- It needs a map from the old scan. The new scan's maps do not work with it, and the app says so. Of your saved maps, only "From the recording, 17 Dec" could drive it.
- It is the last user of the old scanning code. While it stays, most of group A below has to stay too.

**I would retire it**: put a tag on the branch so it can be found again, and release from `main`. If a 3D picture of the room is wanted later, it is better rebuilt on the new scan, which already follows where the camera is.

## A. Nothing uses it: safe to remove once the Capture room is settled

| What | Lines | Why it is there |
|---|---|---|
| `public/scan.js` | 1,316 | The old walk-round scan, replaced by New scan. |
| `public/coded.js`, most of it | about 470 | The old blinking pattern. New scan uses two small functions from it. |
| `public/sequential.js` | 220 | Even older: one light at a time. |
| `tools/film.mjs`, `repeat.mjs`, `blink-codes.mjs` | 189 | Replay films through the old scan. |
| `public/solo.html`, `sim-play.js` | 198 | The simulator as a page of its own. The app never opens it. If you have shared that page anywhere, the shared copy is not affected. |
| `/api/pace` on the server | about 15 | Timing figures from the hunt for the choppy frames, now settled. Nothing asks for them. |
| `/api/log` on the server | about 5 | Only the Capture room sends to it. |

About 2,400 lines, or 3,100 with the Capture room. You would notice no difference.

## B. Only for old maps: removable if you let those maps go

`public/space.js`, `adjust.js`, `map-worker.js` (958 lines) work out a 3D map from separate still viewpoints, the way the first scans were made. New scans arrive finished and never touch them.

Two things still need them: "From the recording, 17 Dec", and the "Separate viewpoints" choice under Map. The 17 Dec map can be converted once into the new form and kept.

With them go two ideas you now meet on every screen: maps made of several viewpoints, and the Viewpoint menu.

## C. Functions to drop, fold in or keep

| Function | Suggestion | Why |
|---|---|---|
| Map, Viewpoint, Choose angle, Rename, Delete on every screen | **Move** to Lights | Used once per scan, shown all the time. |
| "In 3D" or "Flat" | **Drop** the choice | The app can tell: writing and pictures are flat, everything else is 3D. |
| Turn slider | **Fold in** | Turn the tree with a finger instead. |
| "Faster" switch in the scan | **Drop** the switch | Always use it when the phone's camera can. |
| 20 originals that Morph plays exactly | **Drop** the second copy | Same mathematics, listed twice. |
| 28 originals that Morph plays roughly | **Compare** on the tree, you choose | Keep one of each pair in the list (plan 4). |
| Shuffle | **Fold in** | Becomes "Play my favourites", run by the server. |
| Image on the lights | **Keep**, move to Create | Rarely used, but good on a flat wall. |
| Draw: brush, eraser, fill | **Keep**, and save the results | Worth having once drawings last. |
| Words, Music | **Keep** | No substitute for either. |
| The 81 dials | **Keep**, out of the way | A pattern typically uses 8 of them (plan 5). |

## D. Looks unused, but keep

- The simulator, its bench and `/lab`: how scanning is tested without a tree.
- `?replay` and the recordings fetcher: how a bad scan is looked into. They found light 57's fault.
- The `check-*` programs, `copy-scans`, `keep-map`, `photo-scene.py`, `bulbs.py`.
- `compare.js`: the bench uses it.

## E. Saved data and files

**On the NAS:** 10 saved viewpoints for strings of 118, 288, 348, 360, 369 and 420 lights. These come from the simulator, not from your tree. "Viewpoint 9" is an old still. I would remove these 11 after making a copy, and keep all the scans.

**On this computer** (none of it is on GitHub):

| What | Size | |
|---|---|---|
| Films in `recordings/` | 614 MB | From the old scan. Clear. |
| The two filmed walks in `phonescans/` | 414 MB | From the separate recording app, 17 Dec. Their result is kept in `truth/`. Clear. |
| `IMG_4922.MOV` | 30 MB | The choppy-lights film, now settled. Clear. |
| `phonescans/web/` | 352 MB | **Keep.** What the phone saw in each New scan; used to test changes to the scan. |
| `truth/` | 32 MB | **Keep.** The worked-out map used to judge scans. |

Clearing the first three frees about 1 GB. They are pictures of your home, so that is yours to decide.
