/* global Buffer, process */
// Seno contínuo de 950 Hz, 48 kHz mono s16, 30 s (28500 ciclos inteiros: o laço não tem salto).
import { writeFileSync } from "node:fs";
const sr = 48000,
  secs = 30,
  f = 950,
  n = sr * secs;
const data = Buffer.alloc(n * 2);
for (let i = 0; i < n; i++)
  data.writeInt16LE(
    Math.round(Math.sin((2 * Math.PI * f * i) / sr) * 0.5 * 32767),
    i * 2,
  );
const h = Buffer.alloc(44);
h.write("RIFF", 0);
h.writeUInt32LE(36 + data.length, 4);
h.write("WAVEfmt ", 8);
h.writeUInt32LE(16, 16);
h.writeUInt16LE(1, 20);
h.writeUInt16LE(1, 22);
h.writeUInt32LE(sr, 24);
h.writeUInt32LE(sr * 2, 28);
h.writeUInt16LE(2, 32);
h.writeUInt16LE(16, 34);
h.write("data", 36);
h.writeUInt32LE(data.length, 40);
writeFileSync(process.argv[2], Buffer.concat([h, data]));
