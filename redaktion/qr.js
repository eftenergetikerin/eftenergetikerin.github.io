const SIZE = 41, BLOCKS = 4, DATA = 27, CORRECTION = 16;
const MAX_BYTES = BLOCKS * DATA - 2;
function multiply(a, b) {
  let r = 0;
  for (; b; b >>= 1) { if (b & 1) r ^= a; a = (a << 1) ^ ((a >> 7) * 0x11d); }
  return r;
}
const GENERATOR = Array(CORRECTION).fill(0).with(-1, 1);
for (let i = 0, root = 1; i < CORRECTION; i++, root = multiply(root, 2)) {
  GENERATOR.forEach((g, j) => { GENERATOR[j] = multiply(g, root) ^ (GENERATOR[j + 1] ?? 0); });
}
function correction(block) {
  const rest = Array(CORRECTION).fill(0);
  for (const b of block) {
    const factor = b ^ rest.shift();
    rest.push(0);
    GENERATOR.forEach((g, i) => { rest[i] ^= multiply(g, factor); });
  }
  return rest;
}
function encode(bytes) {
  const bits = ['0100', bytes.length.toString(2).padStart(8, '0'), ...Array.from(bytes, (b) => b.toString(2).padStart(8, '0')), '0000'].join('');
  const words = bits.match(/.{8}/g).map((b) => parseInt(b, 2));
  for (let i = 0; words.length < BLOCKS * DATA; i++) words.push(i % 2 ? 0x11 : 0xec);
  const blocks = Array.from({ length: BLOCKS }, (_, i) => words.slice(i * DATA, (i + 1) * DATA));
  const interleave = (list) => list[0].flatMap((_, i) => list.map((b) => b[i]));
  return [...interleave(blocks), ...interleave(blocks.map(correction))].map((w) => w.toString(2).padStart(8, '0')).join('');
}
const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
  (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0,
];
function build(bits, mask) {
  const rows = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  const set = (x, y, dark) => { if (rows[y]?.[x] !== undefined) rows[y][x] = Boolean(dark); };
  for (let i = 0; i < SIZE; i++) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
  const square = (cx, cy, radius, light) => {
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) set(cx + dx, cy + dy, !light.includes(Math.max(Math.abs(dx), Math.abs(dy))));
  };
  for (const [x, y] of [[3, 3], [SIZE - 4, 3], [3, SIZE - 4]]) square(x, y, 4, [2, 4]);
  square(34, 34, 2, [1]);
  let rest = mask;
  for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >> 9) * 0x537);
  const format = ((mask << 10) | rest) ^ 0x5412;
  for (let i = 0; i < 15; i++) {
    const dark = (format >> i) & 1;
    if (i < 8) { set(8, i < 6 ? i : i + 1, dark); set(SIZE - 1 - i, 8, dark); }
    else { set(i === 8 ? 7 : 14 - i, 8, dark); set(8, SIZE - 15 + i, dark); }
  }
  set(8, SIZE - 8, true);
  let n = 0;
  for (let right = SIZE - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let i = 0; i < SIZE; i++) for (const x of [right, right - 1]) {
      const y = (right + 1) & 2 ? i : SIZE - 1 - i;
      if (rows[y][x] === null) rows[y][x] = (bits[n++] === '1') !== MASKS[mask](x, y);
    }
  }
  return rows;
}
function penalty(rows) {
  const lines = [...rows, ...rows.map((_, x) => rows.map((r) => r[x]))].map((l) => l.map(Number).join(''));
  let sum = 0;
  for (const l of lines) {
    for (const [run] of l.matchAll(/0{5,}|1{5,}/g)) sum += run.length - 2;
    sum += 40 * [...l.matchAll(/(?=00001011101|10111010000)/g)].length;
  }
  for (let y = 1; y < SIZE; y++) for (let x = 1; x < SIZE; x++) if (rows[y][x] === rows[y - 1][x] && rows[y][x] === rows[y][x - 1] && rows[y][x] === rows[y - 1][x - 1]) sum += 3;
  const dark = rows.flat().filter(Boolean).length / SIZE ** 2;
  return sum + 10 * Math.floor(Math.abs(dark - 0.5) * 20);
}
export function qrCode(text) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > MAX_BYTES) return null;
  const bits = encode(bytes);
  return MASKS.map((_, mask) => build(bits, mask)).map((rows) => [penalty(rows), rows]).sort(([a], [b]) => a - b)[0][1];
}
export const transfer = ({ holder, iban, cents, reference }) =>
  ['BCD', '002', '1', 'SCT', '', holder, iban.replace(/ /g, ''), `EUR${(cents / 100).toFixed(2)}`, '', '', reference].join('\n');
