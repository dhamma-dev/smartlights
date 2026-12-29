# Smart Lights: review and plan

21 December 2026. The safety fixes are live on the NAS. The new app (plans 1 to 8) is built, at `/new` beside the older one: see "What was built" in [the order to build it in](9-build-order.md). Nothing has been removed.

## In short

The hard parts are done and they are good: a scan that places every light in a minute or two, patterns that know the shape of the tree, and frames that arrive smoothly. The six check programs all pass.

What is weak is everything around them:

1. **Your scans are one bad moment from being lost**, and brightness, Off and a second phone all misbehave. These are small fixes and should come first.
2. **The phone owns the lights when the server should.** Most of the odd behaviour comes from this, and no good first screen can be built on it.
3. **The app shows its workshop, not the lights.** There is no first screen, no real Off switch and no way to see a pattern before playing it. The patterns are there twice, in three lists, by name only.

A useful number: **a pattern typically uses 8 of the 81 dials.** So each pattern can have a short panel of its own, with nothing taken away.

## Read these

**First**
- [What should be done](to-do.md): 26 items, the urgent ones first, each marked with how it was found
- [Unused code and functionality](unused.md): about 4,000 lines that could go, and what to do with each function

**The new experience, a layer at a time**
1. [The experience](1-experience.md): what it is for, the shape, the rules, the words
2. [One truth about the lights](2-one-truth.md): the server remembers, every phone agrees
3. [Now](3-now.md): the first screen, timers, everyday life
4. [Patterns](4-patterns.md): one list, moving pictures, groups by what you see
5. [Adjust](5-adjust.md): a few big controls, blending, your colours
6. [Create](6-create.md): painting, words, pictures, music
7. [Scanning and the lights](7-scan-and-lights.md): the walk, telling scans apart, set-up
8. [Look, touch and words](8-look-and-feel.md)
9. [The order to build it in](9-build-order.md)

## What I need from you

| | Question | What I would do |
|---|---|---|
| 1 | Retire the Capture room? | Yes, with a tag so it can be found again |
| 2 | Remove the unused code (group A)? | Yes, right after that |
| 3 | Remove the 11 leftover viewpoints on the NAS? | Yes, after a copy is made |
| 4 | Is the shape right: Now, Patterns, Create, with set-up behind a gear? | Look at the sketches first |
| 5 | Are dusk timers wanted soon? | After the Now screen, unless you say sooner |

None of these holds up stage 0.
