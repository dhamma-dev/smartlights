# Smart lights

Drives strings of addressable lights (through a [WLED](https://kno.wled.ge) controller) from a phone. The phone's camera learns where every light is, so effects are drawn in the shape the lights really make. The server here plays the effects itself, so the lights carry on with the phone asleep.

## The two apps

The server's own address opens the first app, where everything was worked out. `/new` opens the new one, made for every day: the lights as they are at this moment, on, off, brightness and favourites on the first screen; a wall of moving patterns; painting, words and music; and, behind the gear, the scan, timers and set-up. Both can be open at once, on any number of phones: the server knows what the lights are doing, and they all show it.

The camera and the microphone need the `https` address. On a phone, "Add to Home Screen" gives the new app an icon of its own.

Under Lights there are simple addresses (`/do/<key>/on`, `off`, `next`, `play/fire` and so on) for a phone's shortcuts or a button on the wall, and a copy of everything to save and put back.

## Run it on a NAS

The image is built by GitHub from this repository, for Intel/AMD and ARM machines:

```
ghcr.io/dhamma-dev/smartlights:latest
```

### As a Portainer stack

1. Stacks, then Add stack. Name it `smartlights`.
2. Either paste [compose.yaml](compose.yaml) into the web editor, or choose Repository and give `https://github.com/dhamma-dev/smartlights` with the compose path `compose.yaml`.
3. Under Environment variables, set `WLED` to the controller's address and `CERT_NAMES` to the NAS's address. If the NAS already uses port 8443 or 8080, set `HTTPS_PORT` or `HTTP_PORT` to free ones.
4. Deploy the stack.
5. On the phone, open `https://<the NAS's address>:8443` and accept the certificate (once).

To move to a newer image: under Images, pull `ghcr.io/dhamma-dev/smartlights:latest`, then redeploy the stack (not the container's own Recreate, which copies the old container's settings). Whatever was playing carries on.

`http://<the NAS's address>:8080/api/health` says which build is running, whether it can save, and whether https is up.

### By hand

1. Copy [compose.yaml](compose.yaml) to the NAS and set `WLED` to the controller's address.
2. `docker compose up -d`
3. On the phone, open `https://<the NAS's address>:8443` and accept the certificate (once).

To move to a newer image: `docker compose pull && docker compose up -d`.

### Settings

| Setting | What it is |
| --- | --- |
| `WLED` | The controller's address. Several controllers: `192.168.1.50:300,192.168.1.51:200` (address:lights). Without it there are only simulated lights. |
| `CERT_NAMES` | The NAS's address, and any name it goes by, for the https certificate: `192.168.1.20,nas.local`. |
| `LEDS`, `STRINGS` | How many lights, and how many on each string (`STRINGS=50,50,100`), if the controller should not be asked. |
| `HTTPS_PORT`, `HTTP_PORT` | In the compose file only: the ports on the NAS, 8443 and 8080 unless set. |
| `PUID`, `PGID` | The user and group the server runs as in the container: 1000 and 1000 unless set. |
| `PORT`, `TLS_PORT` | The ports inside the container: 8080 and 8443. |
| `ALWAYS_ON=1` | Never rest (see below). |
| `WLED_PORT`, `WLED_HTTP_PORT` | The controller's ports for frames (4048) and for its own web page (80), if they were changed. |

### When the lights are switched off

If the controller stops answering (three knocks on its web port, ten seconds apart), the server takes the lights to be off and rests: no frames are worked out and none are sent. It knocks every five seconds, and carries on with what it was playing a few seconds after the controller is back. At rest it uses no processor time to speak of, and the memory of an idle Node program (tens of megabytes).

### What is kept

Everything the server saves is in `/data` (the `smartlights-data` volume): the scans (`calibration.json`), favourites, colours, drawings and timers (`home.json`), the https certificate, what was last playing, and recordings of the last ten scans.

Copies of the scans are kept beside them, in `scan-copies`: the latest, how they were before the last change, and how they were at the start of each of the last seven days on which they changed. If the scans cannot be read, the best copy takes their place and the app says so. To go back to a copy yourself, put it in place of `calibration.json`.

`/data` can instead be a folder of the NAS's own (`/volume1/docker/smartlights:/data`, say). If that folder belongs to somebody else, the container hands it to the user the server runs as when it starts; set `PUID` and `PGID` to the folder's owner to keep it theirs.

To bring scans over from another machine that is running the server, over the network:

```
node tools/copy-scans.mjs http://<the other machine>:8080 http://<the NAS>:8080
```

or by copying the file in:

```
docker cp calibration.json smartlights:/data/calibration.json
docker restart smartlights
```

## Run it from source

```
npm install
WLED=192.168.1.83 node server.js
```

Without `WLED` it runs with simulated lights: `http://localhost:8080/sim` shows them, `http://localhost:8080/lab` is the phone app pointed at them, and `http://localhost:8080/new?cam=sim` is the new app with the simulator for a camera. `?replay=<name>` there goes through a recorded walk again.

## Scan the lights

In the new app, tap the gear, then Scan again. There are two ways, and the scan keeps to the one used last:

- **Walk round**, for a tree, or anything with a front and a back: walk slowly round the lights with the phone, and each light turns green once its place is known. Every light ends up placed in all three directions.
- **From one spot**, for lights on a floor or flat on a wall: hold the phone still over them for about twenty seconds. All the lights blink codes at once; then only those that were missed, with the rest dark; then every other one of what is left. This does better where lights lie close together and their glows run into each other. The layout is flat, as seen from there.

Lights that turn out to lie flat are shown, and played, as seen from above. If that is wrong, open the scan under the gear: "They are lying down" and "Which way is up" change it.

## Take the lights somewhere else

The usual server stays at home, so a laptop with this folder on it can stand in for it. At home, before leaving:

```
npm run away -- pack http://<the usual server>:8080
```

There, plug the lights in. A WLED controller that cannot find its usual Wi-Fi makes a network of its own (`WLED-AP`, or whatever it is set to): join the laptop and the phone to that, or use it once to tell the controller the Wi-Fi of the house, at `http://4.3.2.1`. Then

```
npm run away
```

finds the controller, starts the server with the scans and favourites from home, and says what to open on the phone. No internet is needed.

## Try the scan on simulated scenes

With simulated lights, the simulator can film a walk round any of its scenes as a phone would, for the new scan to be tried on with the true place of every light known. Open

```
http://localhost:8080/sim?bench=tree,hooks,stairs
```

(any of the simulator's scenes, by the names in `public/scenes.js`; `&seconds=150` sets the length of the walk, `&room=3.5` a lit room, `&walk=spot` a phone held in one place and turned over the lights). Each walk is filmed a picture at a time on a clock of its own, a good deal faster than it would take to walk, and saved under `recordings/` like a phone's. Then

```
node tools/bench.mjs recordings/*.json
```

goes through each as the phone would have and says how many lights were placed, how soon, and how far each ended up from where it really is. (From one spot nothing can be placed: the scan then keeps the lights flat, as seen from there, and that is marked in degrees.)

`npm test` runs every check there is, in about half a minute. GitHub runs the same before it publishes an image.
