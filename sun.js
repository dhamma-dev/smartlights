// Clock times and dusk, for the timers: when it is "23:00" or sunset where the lights are, worked
// out here from the time zone and the place. No outside service is asked, and the container's own
// clock setting does not matter: the phone says which time zone it is in.

import { PLACES } from './places.js';

const parts = new Map(); // a time zone -> its formatter (they are slow to make)
function formatter(zone) {
  if (!parts.has(zone)) {
    parts.set(zone, new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    }));
  }
  return parts.get(zone);
}
export const isZone = (zone) => {
  try {
    formatter(String(zone));
    return typeof zone === 'string' && !!zone;
  } catch {
    return false;
  }
};

// What the clock on the wall says there: { y, m, d, h, min, s }.
export function wall(at, zone) {
  const got = Object.fromEntries(formatter(zone).formatToParts(new Date(at)).map((p) => [p.type, Number(p.value)]));
  return { y: got.year, m: got.month, d: got.day, h: got.hour, min: got.minute, s: got.second };
}

// When the clock there says h:min on that day. (A time the clocks skip in spring comes out an hour
// on, and of a time that comes twice in autumn the first is meant.)
export function moment({ y, m, d }, h, min, zone) {
  const wanted = Date.UTC(y, m - 1, d, h, min);
  let at = wanted;
  for (let k = 0; k < 3; k++) {
    const w = wall(at, zone);
    const off = wanted - Date.UTC(w.y, w.m - 1, w.d, w.h, w.min);
    if (!off) break;
    at += off;
  }
  const earlier = at - 36e5;
  const e = wall(earlier, zone);
  return Date.UTC(e.y, e.m - 1, e.d, e.h, e.min) === wanted ? earlier : at;
}

// Sunset on that day (as a day on the calendar there), by the usual almanac sums: right to a
// minute or two. Null where the sun does not set that day.
export function sunset({ y, m, d }, lat, lon) {
  const rad = Math.PI / 180;
  const noon = Date.UTC(y, m - 1, d, 12) - (lon / 15) * 36e5; // about midday there
  const days = noon / 864e5 + 2440587.5 - 2451545;
  const mean = (357.5291 + 0.98560028 * days) * rad;
  const centre = 1.9148 * Math.sin(mean) + 0.02 * Math.sin(2 * mean) + 0.0003 * Math.sin(3 * mean);
  const along = mean + (centre + 180 + 102.9372) * rad;
  const transit = days + 0.0053 * Math.sin(mean) - 0.0069 * Math.sin(2 * along);
  const tilt = Math.asin(Math.sin(along) * Math.sin(23.4397 * rad));
  const cos = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * Math.sin(tilt)) / (Math.cos(lat * rad) * Math.cos(tilt));
  if (!(cos >= -1 && cos <= 1)) return null;
  return Math.round((transit + Math.acos(cos) / (2 * Math.PI) + 2451545 - 2440587.5) * 864e5);
}

// Roughly where a time zone's main town is: [lat, lon], or null.
export function placeOf(zone) {
  const cut = String(zone).indexOf('/');
  const list = PLACES[String(zone).slice(0, cut)];
  const row = list?.split(',').find((r) => r.startsWith(`${zone.slice(cut + 1)} `));
  return row ? row.split(' ').slice(1).map(Number) : null;
}
