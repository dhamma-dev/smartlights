# Smart lights

Drives strings of addressable lights (through a [WLED](https://kno.wled.ge) controller) from a phone. The phone's camera learns where every light is, so effects are drawn in the shape the lights really make. The server here plays the effects itself, so the lights carry on with the phone asleep.

## Run it on a NAS

The image is built by GitHub from this repository, for Intel/AMD and ARM machines:

```
ghcr.io/dhamma-dev/smartlights:latest
```

1. Copy [compose.yaml](compose.yaml) to the NAS and set `WLED` to the controller's address.
2. `docker compose up -d`
3. On the phone, open `https://<the NAS's address>:8443` and accept the certificate (once).

While this repository is private so is the image, and the NAS has to sign in to fetch it: `docker login ghcr.io` with your GitHub name and a token that may read packages.

To move to a newer image: `docker compose pull && docker compose up -d`. Whatever was playing carries on.

### Settings

| Setting | What it is |
| --- | --- |
| `WLED` | The controller's address. Several controllers: `192.168.1.50:300,192.168.1.51:200` (address:lights). Without it there are only simulated lights. |
| `CERT_NAMES` | The NAS's address, and any name it goes by, for the https certificate: `192.168.1.20,nas.local`. |
| `LEDS`, `STRINGS` | How many lights, and how many on each string (`STRINGS=50,50,100`), if the controller should not be asked. |
| `PORT`, `TLS_PORT` | The ports inside the container: 8080 and 8443. |
| `ALWAYS_ON=1` | Never rest (see below). |
| `WLED_PORT`, `WLED_HTTP_PORT` | The controller's ports for frames (4048) and for its own web page (80), if they were changed. |

### When the lights are switched off

If the controller stops answering (three knocks on its web port, ten seconds apart), the server takes the lights to be off and rests: no frames are worked out and none are sent. It knocks every five seconds, and carries on with what it was playing a few seconds after the controller is back. At rest it uses no processor time to speak of, and the memory of an idle Node program (tens of megabytes).

### What is kept

Everything the server saves is in `/data` (the `smartlights-data` volume): the scans (`calibration.json`), the https certificate, and what was last playing. To bring scans over from another machine:

```
docker cp calibration.json smartlights:/data/calibration.json
docker restart smartlights
```

## Run it from source

```
npm install
WLED=192.168.1.83 node server.js
```

Without `WLED` it runs with simulated lights: `http://localhost:8080/sim` shows them, `http://localhost:8080/lab` is the phone app pointed at them.
