// Reads single files out of a jar. Other zip readers refuse a jar that holds the
// same name twice (often a LICENSE), while Java and the game accept it.
const fs = require('fs');
const zlib = require('zlib');

/** { names, read(name) } for a jar file or a jar already in memory. read() gives a Buffer, or null. */
function openJar(source) {
  const buf = Buffer.isBuffer(source) ? source : fs.readFileSync(source);
  let end = buf.length - 22;
  const first = Math.max(0, end - 65535);
  while (end >= first && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < first) throw new Error('Not a jar file');
  const entries = new Map();
  let at = buf.readUInt32LE(end + 16);
  for (let left = buf.readUInt16LE(end + 10); left > 0 && at + 46 <= buf.length && buf.readUInt32LE(at) === 0x02014b50; left--) {
    const nameLength = buf.readUInt16LE(at + 28);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
    entries.set(name, { method: buf.readUInt16LE(at + 10), packed: buf.readUInt32LE(at + 20), size: buf.readUInt32LE(at + 24), offset: buf.readUInt32LE(at + 42) });
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return {
    names: [...entries.keys()],
    read(name) {
      const entry = entries.get(name);
      if (!entry) return null;
      const start = entry.offset + 30 + buf.readUInt16LE(entry.offset + 26) + buf.readUInt16LE(entry.offset + 28);
      const data = buf.subarray(start, start + entry.packed);
      // The stated size is the limit, so a crafted jar cannot fill the memory.
      return entry.method === 0 ? data : zlib.inflateRawSync(data, { maxOutputLength: Math.max(1, entry.size) });
    },
  };
}

module.exports = { openJar };
