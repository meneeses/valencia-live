// Reads single files out of a zip as a stream of lines, so that a 270 MB table never has to fit
// in memory. Only what GTFS needs: stored or deflated entries, found through the directory.
import { closeSync, openSync, readSync, statSync, createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { createInflateRaw } from 'node:zlib';

export function openZip(path) {
  const size = statSync(path).size;
  const file = openSync(path, 'r');
  const read = (at, length) => {
    const buffer = Buffer.alloc(length);
    readSync(file, buffer, 0, length, at);
    return buffer;
  };
  const tail = read(Math.max(0, size - 66_000), Math.min(size, 66_000));
  const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) {
    closeSync(file);
    throw new Error(`Not a whole zip file: ${path}`);
  }
  const directory = read(tail.readUInt32LE(end + 16), tail.readUInt32LE(end + 12));
  const entries = new Map();
  for (let at = 0; at < directory.length; ) {
    const nameLength = directory.readUInt16LE(at + 28);
    const name = directory.toString('utf8', at + 46, at + 46 + nameLength);
    const header = directory.readUInt32LE(at + 42);
    const local = read(header, 30);
    const start = header + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
    entries.set(name, { method: directory.readUInt16LE(at + 10), start, length: directory.readUInt32LE(at + 20) });
    at += 46 + nameLength + directory.readUInt16LE(at + 30) + directory.readUInt16LE(at + 32);
  }
  closeSync(file);

  /** Rows as objects. GTFS files here have no quoted commas; a quoted field is just unwrapped. */
  async function* rows(name) {
    const entry = entries.get(name);
    if (!entry) return;
    const bytes = createReadStream(path, { start: entry.start, end: entry.start + entry.length - 1 });
    const lines = createInterface({ input: entry.method === 8 ? bytes.pipe(createInflateRaw()) : bytes, crlfDelay: Infinity });
    let header = null;
    for await (const line of lines) {
      const cells = cellsOf(line.replace(/^\uFEFF/, ''));
      if (!header) header = cells;
      else if (line) yield Object.fromEntries(header.map((key, i) => [key, cells[i] ?? '']));
    }
  }
  return { names: [...entries.keys()], rows };
}

/** A comma between quotes belongs to the text. */
const cellsOf = (line) => (line.includes('"') ? [...line.matchAll(/(?:^|,)(?:\s*"((?:[^"]|"")*)"\s*|([^,]*))/g)].map(([, quoted, bare]) => (quoted?.replaceAll('""', '"') ?? bare).trim()) : line.split(',').map((cell) => cell.trim()));
