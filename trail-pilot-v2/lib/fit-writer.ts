/**
 * Écriture minimale de fichiers FIT (format Garmin, aussi lu par Coros, Suunto, Wahoo) :
 * définitions et messages, en-tête de 14 octets et CRC. Sans dépendance, utilisable côté navigateur et en test.
 */
const CRC = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400];
function crc16(bytes: number[], from = 0, to = bytes.length) {
  let c = 0;
  for (let i = from; i < to; i++) {
    const b = bytes[i];
    let t = CRC[c & 0xf]; c = (c >> 4) & 0x0fff; c = c ^ t ^ CRC[b & 0xf];
    t = CRC[c & 0xf]; c = (c >> 4) & 0x0fff; c = c ^ t ^ CRC[(b >> 4) & 0xf];
  }
  return c;
}

export type Field = [num: number, size: number, base: number];
export const ENUM = 0x00, U8 = 0x02, U16 = 0x84, S32 = 0x85, U32 = 0x86, U32Z = 0x8c, STR = 0x07;
/** Secondes entre l’époque Unix et l’époque FIT (31 décembre 1989). */
export const FIT_EPOCH = 631065600;
export const fitTime = (ms: number) => Math.max(0, Math.floor(ms / 1000) - FIT_EPOCH);
/** Degrés → semi-cercles (unité de position FIT). */
export const semi = (deg: number) => Math.round(deg * (2 ** 31 / 180));

/** Chaîne tronquée sans couper un caractère : au plus `max` octets UTF-8. */
function utf8(s: string, max: number) {
  const enc = new TextEncoder();
  let out = enc.encode(s);
  let str = s;
  while (out.length > max && str.length) { str = str.slice(0, -1); out = enc.encode(str); }
  return [...out];
}

export class Fit {
  data: number[] = [];
  def(local: number, global: number, fields: Field[]) {
    this.data.push(0x40 | local, 0, 0, global & 0xff, global >> 8, fields.length);
    for (const [n, s, b] of fields) this.data.push(n, s, b);
  }
  msg(local: number, fields: Field[], values: (number | string)[]) {
    this.data.push(local);
    fields.forEach(([, size, base], i) => {
      const v = values[i];
      if (base === STR) {
        const enc = utf8(String(v), size - 1);
        while (enc.length < size) enc.push(0);
        this.data.push(...enc);
      } else {
        let n = Number(v) >>> 0;
        for (let k = 0; k < size; k++) { this.data.push(n & 0xff); n = Math.floor(n / 256); }
      }
    });
  }
  bytes(): Uint8Array {
    const h = [14, 0x20, 2132 & 0xff, 2132 >> 8, ...[0, 8, 16, 24].map((s) => (this.data.length >>> s) & 0xff), 0x2e, 0x46, 0x49, 0x54];
    const hc = crc16(h);
    const all = [...h, hc & 0xff, hc >> 8, ...this.data];
    const c = crc16(all, 14);
    all.push(c & 0xff, c >> 8);
    return Uint8Array.from(all);
  }
}
