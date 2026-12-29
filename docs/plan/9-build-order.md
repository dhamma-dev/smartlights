# Plan 9. The order to build it in

Each stage ends with something you use on the tree and judge. No stage leaves the app worse than it was. The old screens stay within reach until the last stage.

## The tree sets the timetable

It is 21 December. Some things can only be settled with the real tree, and it will come down in a few weeks. Those go early:

- Choosing between the 28 near-twins (plan 4)
- Your verdict on the five whole-tree patterns
- Matching colours to the real bulbs by eye (plan 5)
- Two scans with a few lights moved in between, kept as recordings, so that a partial rescan can be built later without the tree (plan 7)
- One evening with the Now screen in the dark beside it

Everything else can be finished against the simulator and your saved scan.

## Stages

| | What you get | Plans | Size |
|---|---|---|---|
| **0. Safety** | Scans cannot be lost. Dimmed stays dimmed, off stays off, a second phone does no harm. Checks run before every image, which is built from `main`. **Done 21 December, but for building from `main`.** | to-do 1 to 5, 7 to 13 | small |
| **1. Tree evening** | A small page to compare the 28 pairs and judge the five, on the real lights. You choose; the list is settled. | 4 | small |
| **2. One truth** | The server holds everything, and every phone agrees. Looks the same as today, behaves far better. | 2 | medium |
| **3. Now** | The new first screen: your tree in 3D, on, off, brightness, favourites. The app opens here. Old tabs are one tap away. | 1, 3, 8 | large |
| **4. Patterns** | The moving wall, one list, groups by what you see. The effect lists on the Draw tab go. | 4 | medium |
| **5. Adjust** | Big controls, blending, your colours, the dials that count. The Morph tab becomes Explore. | 5 | large |
| **6. Lights** | The guided scan, scans you can tell apart, where you watch from. The Calibrate tab goes. | 7 | medium |
| **7. Create** | Painting on the tree, saved drawings, words, music. The Draw tab goes. | 6 | large |
| **8. Timers and the rest** | Dusk and bedtime, play my favourites, Siri through Shortcuts, home screen icon. | 3, 8 | medium |
| **9. Clear out** | The last old screens and the unused code go. | [unused.md](unused.md) | small |

If timers matter most to you they can move up to straight after stage 3; they only need stage 2.

The unused code of group A can go any time after stage 0. Earlier is better: there is less to carry.

## How it is built

- **No framework and no build step**, as now. It has kept the project light: three files on the server, one small package to install, and what you write is what runs.
- **One file per screen.** `app.js` is 1,396 lines holding every screen and all state together. It becomes one small file that talks to the server, one that draws the tree, and one each for Now, Patterns, Adjust, Create and Lights. New screens are written fresh; the old file is emptied stage by stage.
- **Engine, patterns and scan are not touched** by the new screens. They are the parts that are proven.
- **Both live side by side**: the new app at `/new` while it is young, then at `/`, with the old one at `/old` until stage 9.

## What is checked at every stage

1. The check programs, run by GitHub before an image is published: today's six, one for the server (saving, restarting, two phones), and one that opens each screen at phone size and looks for errors.
2. The moments from plan 1, counted in taps, on your phone.
3. Frames on the tree still arrive evenly, thirty a second. Smoothness was hard won.
4. A second phone open the whole time.

## What could go wrong

| Risk | What we do |
|---|---|
| A wall of moving trees is too much for the phone | Try it in stage 1, on the comparing page, before anything rests on it. Fall back to moving only the one you touch. |
| The home-made certificate spoils the home screen icon or the camera | Try it early with an empty page. The everyday app does not need https. |
| Favourites lost in the move from phone to server | The phone keeps its copy until the server confirms. |
| The new app takes long and the old one rots | Every stage ships and replaces something. |
| It ends up plainer and less fun | Explore and "Show every dial" stay. Rule 6 of plan 1. |

## What was built, 21 December

You asked for all of it at once, so stages 2 to 8 were built together, at `/new`. The older app is untouched at `/`.

**In it:** the tree in 3D from your own scan, showing what the lights show; on, off, brightness, back and favourites; 98 moving patterns in nine groups, with search; Adjust with colours of your own (also from a photo), a surprise with Undo, blending and all the dials; painting on the tree that saves itself; words; music; the guided scan; where you watch from; scans you can tell apart, with Undo; dusk and bedtime timers, favourites in turn, off in a while; simple addresses for Shortcuts; a copy of everything.

**Not in it:** the Explore map (it is still in the older app); a partial rescan; stage 1, the evening of comparing near-twins on the tree; clearing out the older app and the unused code.

**Still to be seen on the real thing:** Safari on the phone, the microphone, a scan made with the new screen (it was tried on walks your phone recorded), and the home screen icon with the home-made certificate.

## Added since

**22 December.** A scan "From one spot" beside the walk, for lights on a floor or a wall: the old fixed scan, brought back because the walk struggled where lights lay close together and glared. Lights lying down are shown and played from above. `npm run away` runs the lights from a laptop, for taking them somewhere. Tried on made-up lights and in the simulator; not yet with the real camera, nor away from home.
