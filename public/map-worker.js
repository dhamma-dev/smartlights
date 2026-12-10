// Makes the 3D map part-way through a scan, off the page's own thread, so the camera pictures
// keep being followed meanwhile.
import { reconstruct } from './space.js';

onmessage = ({ data }) => {
  let space = null;
  try {
    const made = reconstruct(data.views, data.strings);
    // The page wants the whole map; a scan in progress only these parts of it, as plain numbers.
    space = data.whole ? made : made && { located: made.located, flat: made.flat, focal: made.focal, points: made.points, sure: made.sure, sightings: made.sightings, angle: made.angle, doubt: made.doubt };
  } catch {
    space = null;
  }
  postMessage({ id: data.id, space });
};
