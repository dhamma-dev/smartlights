// Keeping files safely.
//
// A file is never written over in place: a power cut half-way would leave neither the old nor the
// new. The new one is written beside it and then takes its place in a single step.
//
// The scans file is worth more care than that, since every scan is in it. Copies of it are kept
// in a folder beside it (scan-copies): the same again, how it was before the last change, and how
// it was at the start of each of the last seven days on which it changed. If the file cannot be
// read, it is put aside (never written over) and the best of the copies takes its place.

import fs from 'node:fs';
import path from 'node:path';

const DAYS = 7;
const SAY_FOR = 14 * 864e5; // ms: how long the server goes on saying that the file could not be read

// Write `text` as `file`, whole or not at all.
export function replaceFile(file, text) {
  const next = `${file}.new`;
  const at = fs.openSync(next, 'w');
  try {
    fs.writeFileSync(at, text);
    fs.fsyncSync(at); // (on the disk itself, before it takes the old one's place)
  } finally {
    fs.closeSync(at);
  }
  try {
    fs.renameSync(next, file);
  } catch (err) {
    // A single file handed to a container from outside cannot be swapped, only written to.
    if (err.code !== 'EBUSY') throw err;
    fs.writeFileSync(file, text);
    fs.rmSync(next, { force: true });
  }
}

// The scans file: every saved viewpoint, and which map each set of lights is using.
export function createScans(file) {
  const folder = path.join(path.dirname(file), 'scan-copies');
  const copy = (name) => path.join(folder, name);
  const list = (start) => {
    try {
      return fs.readdirSync(folder).filter((name) => name.startsWith(start)).sort();
    } catch {
      return [];
    }
  };

  // What the text of a scans file says, or null if it is not one.
  const understood = (text) => {
    try {
      const saved = JSON.parse(text);
      if (Array.isArray(saved.views)) return saved;
      // A file from before there were several viewpoints holds just one calibration.
      if (saved.points) return { views: [{ id: 'first', name: 'Viewpoint 1', ...saved }] };
    } catch {}
    return null;
  };

  function read() {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return { text: null, saved: { views: [] } };
      throw new Error(`The scans file cannot be read (${err.message})`);
    }
    return { text, saved: understood(text) || mend() };
  }

  // The file is there and makes no sense: put it aside, and the best copy in its place.
  function mend() {
    fs.mkdirSync(folder, { recursive: true });
    for (const name of ['latest.json', 'before-last-change.json', ...list('day-').reverse()]) {
      let text;
      try {
        text = fs.readFileSync(copy(name), 'utf8');
      } catch {
        continue;
      }
      const saved = understood(text);
      if (!saved) continue;
      fs.renameSync(file, copy(`unreadable-${Date.now()}-mended.json`));
      replaceFile(file, text);
      console.log(`The scans file could not be read. It is kept in ${folder}, and the copy ${name} is used instead.`);
      return saved;
    }
    fs.renameSync(file, copy(`unreadable-${Date.now()}-lost.json`));
    console.log(`The scans file could not be read, and there is no copy that can. It is kept in ${folder}.`);
    return { views: [] };
  }

  // (The file itself is what matters: if a copy cannot be made, the scan is still saved.)
  function keepCopies(was, text) {
    try {
      fs.mkdirSync(folder, { recursive: true });
      if (was !== null) {
        const today = `day-${new Date().toISOString().slice(0, 10)}.json`;
        if (!fs.existsSync(copy(today))) replaceFile(copy(today), was);
        for (const old of list('day-').filter((name) => name.endsWith('.json')).slice(0, -DAYS)) fs.rmSync(copy(old), { force: true });
        replaceFile(copy('before-last-change.json'), was);
      }
      replaceFile(copy('latest.json'), text);
    } catch (err) {
      console.log(`The scans are saved, but no copy could be kept of them (${err.message})`);
    }
  }

  return {
    load: () => read().saved,
    save(saved) {
      const { text: was } = read();
      const text = JSON.stringify(saved);
      if (text === was) return;
      replaceFile(file, text);
      keepCopies(was, text);
    },
    // Something the user should be told, or null.
    get notice() {
      const last = list('unreadable-').at(-1);
      const at = Number(last?.split('-')[1]);
      if (!(Date.now() - at < SAY_FOR)) return null;
      const lost = last.endsWith('-lost.json');
      return {
        at,
        text: lost
          ? 'The file with your scans could not be read, and no copy of it could be either. It is kept in the scan-copies folder on the server.'
          : 'The file with your scans could not be read, so the last good copy was put back. Check that your newest scan is there.',
      };
    },
  };
}

// A smaller file of settings that is read once and kept in mind: what the user has made (favourites,
// drawings, timers...). The way it was before the last change is kept beside it, and is used if the
// file itself cannot be read.
//   fresh(): what it holds before anything has been saved.  fits(saved): whether that is such a file.
export function createBook(file, { fresh, fits }) {
  const before = `${file}.before`;
  let held = null;
  const read = (from) => {
    try {
      const saved = JSON.parse(fs.readFileSync(from, 'utf8'));
      return fits(saved) ? saved : null;
    } catch {
      return null;
    }
  };
  return {
    load() {
      if (held) return held;
      held = read(file);
      if (!held) {
        const there = fs.existsSync(file);
        held = read(before);
        if (there) {
          console.log(`${path.basename(file)} could not be read, and is put aside. ${held ? 'The copy from before its last change is used instead.' : 'There is no copy that can be.'}`);
          fs.renameSync(file, `${file}.unreadable-${Date.now()}`);
        }
      }
      held = { ...fresh(), ...held };
      return held;
    },
    save() {
      const text = JSON.stringify(held);
      try {
        const was = fs.readFileSync(file, 'utf8');
        if (was === text) return;
        replaceFile(before, was);
      } catch {}
      replaceFile(file, text);
    },
  };
}
