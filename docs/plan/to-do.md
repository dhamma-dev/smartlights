# What should be done

From a review of the whole project on 21 December 2026. Each item says how it was found:

- **tried**: made to happen on a throwaway copy of the server or the app
- **read**: seen in the code, not made to happen
- **earlier**: known from work before this review

Size is small (one sitting, one place), medium (several places) or large (a piece of work of its own).

## 1. Protect what you have

These are faults in the app as it stood on 21 December 2026. None of them needs the new design, and all of them carry over into it.

**All but 6 were put right that same day** (they reach the NAS with the next release). Drawings now come back after a reload as a dot of colour at each light; keeping the strokes themselves is still to do.

| | What happens now | What to do | Found | Size |
|---|---|---|---|---|
| 1 | **All scans can be lost at once.** They live in one file that is written over in place. I cut the file short, as a power cut would: the server gave 0 of 5 scans, said nothing, and the next save wiped the other five for good. | Write to a second file and swap it in. Keep the last few copies. Never save over a file that cannot be read; say so instead. | tried | small |
| 2 | **A second phone can turn the lights dark.** With a pattern playing, I opened the app as a new device and tapped the page once. The pattern stopped and every light went out, because that phone had nothing chosen. | A phone that joins takes on what is playing. (Plan 2 does this properly. A small fix can go in before it.) | tried | small |
| 3 | **Reloading the page sets the lights to full brightness.** Dimmed to 15%, reloaded, back at 100%. | Keep brightness on the server. | tried | small |
| 4 | **"Off" does not survive a restart.** After "Off" and a restart of the server, the lights come on in full warm white. So an update or a power cut at night lights the tree. | Remember that they were off. | tried | small |
| 5 | **The server obeys any web page.** A request marked as coming from another site deleted a scan. Browsers block some of these themselves, but not all. | Refuse requests that come from another site's page. | tried | small |
| 6 | **Drawings vanish** when the page is reloaded. | Save them (plan 6). | tried | medium |
| 7 | **The https certificate runs out after 365 days** and nothing renews it. It is what lets the phone use its camera, so scanning would stop working around December 2027. | Renew it when under a month is left. | read | small |
| 8 | **One bad moment in the player would stop the server**, and it would then restart into the same pattern. I tried nine kinds of nonsense request and could not cause it. | Catch the error, log it, go to a plain pattern. | read | small |
| 9 | **Scan recordings pile up on the NAS** with no limit, and one can be 200 MB. | Keep the last ten. | read | small |

## 2. Make updates dependable

**10, 12 and 13 are done** (21 December 2026). The version shows at the foot of the Calibrate tab. 11 waits on the Capture room.

| | What happens now | What to do | Size |
|---|---|---|---|
| 10 | Six check programs exist and **all six pass**, in about a minute together. But they are only run by hand; GitHub builds and publishes an image without them. | Run them on GitHub before an image is published, and give them one command, `npm test`. | small |
| 11 | The image you run is built from a second branch, which exists only for the Capture room. Every release needs a merge. | Decide on the Capture room ([unused.md](unused.md)), then release from `main`. | small |
| 12 | Nothing checks the server itself: saving, restarting, two phones. Items 1 to 5 would all have been caught. | Add a seventh check. The throwaway test I wrote for this review is most of it. | small |
| 13 | The app does not say which version it is. | Show it under Lights, with "the controller answers" and "last scan". | small |

## 3. Effects

| | What | Found | Size |
|---|---|---|---|
| 14 | On the Morph map, 26 of the 76 patterns showed no name at phone size, among them Quarters, Barber pole and three more of the seven whole-tree ones. That is likely why you could not say if you had found them all. | tried | in plan 4 |
| 15 | 48 patterns exist twice, once under Draw and once under Morph. For 20 the Morph version is the same mathematics. For 28 it is only close. | read | in plan 4 |
| 16 | Two different effects are both called "Marquee", and one effect is "Wireframe" in one place and "Rings" in the other. | read | small |
| 17 | You cannot use your own colours in a pattern beyond the brush colour. | earlier | in plan 5 |
| 18 | Five of the seven whole-tree patterns still need your verdict on the tree: Four colours, Colour wheel, Rising layers, Sinking layers, Winding band. | earlier | yours |
| 19 | The dots on the Morph map move whenever patterns are added, so you cannot learn where things are. | earlier | in plan 5 |
| 20 | Shuffle stops when the phone sleeps, and leaves out every Morph pattern. | read | in plan 3 |

## 4. Scanning

The scan is in good shape: the last ones placed 100 of 100 lights, Scan 9 in 73 seconds. What is left matters mostly for other homes and bigger displays.

| | What | Found | Size |
|---|---|---|---|
| 21 | Scans are called "Scan 7", with no date and no word on how good they are. | read | in plan 7 |
| 22 | With several strings at once, the simulator bench loses lights. One string is good. **Settle this before you buy a second string.** | earlier | large |
| 23 | The simulated living room scene fails. | earlier | medium |
| 24 | The final working-out is slow with several hundred lights. | earlier | medium |
| 25 | A phone that gives no motion readings is turned away. | earlier | medium |
| 26 | The rule that keeps lights placed early in a walk may sometimes keep the worse position. | earlier | small |

## 5. Not worth doing now

- **Faster page loading.** The app is 22 files and about 500 KB, uncompressed, but each file takes about 20 ms from the NAS.
- **A login.** It only makes sense if the app is ever reachable from outside the house. Item 5 is enough at home.
- **Coping with other lights left on during a scan.** You said not to expect it at this stage.
