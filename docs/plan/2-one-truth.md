# Plan 2. One truth about the lights

> **Begun, 21 December 2026.** With the safety fixes the server already knows the brightness, "off", a drawing and who chose the pattern (`GET /api/state`), and phones follow it by asking every two seconds. A slider sends only what it changed (`POST /api/adjust`). What is left of this plan is the rest of what it lists.

The layer nobody sees, and the one the rest stands on. It comes first.

## Today

The server plays the pattern, but the phone decides what it is. Each phone keeps its own pattern, colours, speed and favourites, and sends all of it when it opens. A second phone is told "Another device is driving the lights. Tap anywhere here to take over", and that tap replaces what is playing with whatever that phone last had, even if that is nothing. This one arrangement causes items 2, 3, 4 and 6 of the [to-do list](to-do.md).

## Aim

The server knows everything about the lights. A phone shows it and asks for changes. Any number of phones can be open, and all show the same thing within a moment.

## What the server keeps

| | |
|---|---|
| **Now** | On or off, brightness, the pattern with its colours, speed, size and changed dials, since when |
| **Yours** | Favourites, your colours, drawings, words you used, timers |
| **Lights** | Scans, which one is in use, where you watch from |

Only small things stay on the phone: which screen was open, whether help was seen.

## How phones talk to it

- **Read:** `GET /api/state` gives all of "Now". The live channel that is there already (`/api/events`) sends each change to every open phone.
- **Change:** `PATCH /api/state` with only what changed, such as `{ "brightness": 0.4 }`. The last change wins. A slow phone can no longer send back old settings it never touched.
- **No more owner.** Changing a pattern needs no "taking over".
- **Three things do need the lights to themselves**, because a phone sends every picture: a scan, painting live, and music through the phone's microphone. Each becomes a *visit*: other phones see "Scanning, from another phone", and when it ends, or the phone goes quiet for a few seconds, the lights return to what played before.

## Off and on

- Off is a state of its own. It remembers the pattern and survives a restart. It fades over about a second.
- On brings back exactly what was playing.
- The present rest, when the controller is switched off at the wall, stays as it is.

## Safe saving

- Every file is written beside the old one and swapped in. The last five copies are kept.
- A file that cannot be read is put aside, never overwritten. The app says so and offers the last good copy.
- "Download a copy of everything" under Lights. The first time you will want it is when you change NAS.

## Safe at home

- Refuse changes asked for by another site's page.
- Renew the https certificate by itself.
- Keep the last ten scan recordings.

## Moving over without losing anything

- Existing scans are read as they are.
- Your kept Morph patterns are on your phone, not on the server. The first time the new app opens on that phone it hands them over, and leaves its own copy until the server confirms.
- The old screens keep working throughout: they are taught to read and change the same state.

## Something that comes free

Once On, Off and "play this favourite" are simple addresses on the server, an iPhone Shortcut can call them. That gives "Hey Siri, tree on", a button on the Lock Screen, or a home-automation system later, without building any of it into the app.

## Done when

- Two phones open: a change on one shows on the other within half a second, and neither can blank the lights by opening.
- Restart the server while a pattern plays, while dimmed, and while off: each comes back as it was.
- Cut the saved file short on purpose: nothing is lost and the app says what happened.
- All of this is checked by a program on every release, not by hand.
