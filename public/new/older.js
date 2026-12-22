// Patterns kept by hand on the older app's Morph screen live in each phone's own browser. The first
// time the new app is opened on that phone, they become favourites for every phone. Nothing is taken
// away from the older app.

import { link } from './link.js';
import { toast } from './ui.js';

export async function bringOver() {
  let kept = [];
  try {
    kept = JSON.parse(localStorage.getItem('fx') || '{}').morph?.kept || [];
  } catch {}
  const brought = new Set(JSON.parse(localStorage.getItem('brought-over') || '[]'));
  const fresh = kept.filter((p) => p?.name && Array.isArray(p.genes) && !brought.has(`${p.name}:${p.genes.join()}`));
  let n = 0;
  for (const p of fresh) {
    try {
      await link.do('favourite', { look: { pattern: null, name: p.name, effect: 'morph', genes: p.genes, mix: p.mix, palette: 'own', speed: 1, size: 1 }, name: p.name }, { quiet: true });
      brought.add(`${p.name}:${p.genes.join()}`);
      n++;
    } catch {
      break; // (the next time, then)
    }
  }
  if (!n) return;
  localStorage.setItem('brought-over', JSON.stringify([...brought]));
  toast(n === 1 ? `“${fresh[0].name}”, which you kept in the older app, is among your favourites.` : `${n} patterns you kept in the older app are among your favourites.`, null, null, 9);
}
