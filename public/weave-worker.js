// Works the new scan's map out off the page's own thread, so the camera's pictures keep being
// followed meanwhile.
import { weavePlain } from './weave.js';

onmessage = ({ data }) => {
  let made = null;
  try {
    made = weavePlain(data.job);
  } catch (err) {
    made = { trouble: String(err?.stack ?? err).slice(0, 400) };
  }
  postMessage({ id: data.id, made });
};
