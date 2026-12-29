#!/usr/bin/env node
// npm run gen:drawn: the pictures of app/components/Drawn.tsx, made from our own
// board renders, copper layers, box renders and photos in public/. Run it again
// after gen:board-art or gen:box-art.
import {readFileSync} from 'node:fs';
import sharp from 'sharp';

const OUT = 'public/drawn';
const CLEAR = {r: 0, g: 0, b: 0, alpha: 0};
const GOLD = '#ffb700';
const canvas = (width, height) => sharp({create: {width, height, channels: 4, background: CLEAR}});
const save = (image, name) => image.webp({quality: 86, alphaQuality: 92}).toFile(`${OUT}/${name}.webp`);
const fit = (file, width, height = width) => sharp(file).resize(width, height, {fit: 'contain', background: CLEAR}).png().toBuffer();
const board = (name, file = 'front.png') => `public/boards/${name}/${file}`;

const trimmed = (input) => sharp(input).trim({background: CLEAR, threshold: 1}).png().toBuffer();

/** A square lying down, seen from the corner. */
const ISO = [[0.7071, -0.7071], [0.4082, 0.4082]];
const lay = async (input) => sharp(input).affine(ISO, {background: CLEAR, interpolator: 'bicubic'}).png().toBuffer({resolveWithObject: true});

/** The FC taken apart: the finished top and its copper layers. */
async function layers() {
  const files = ['front.png', 'layer-f-w1024.webp', 'layer-in1-w1024.webp', 'layer-in2-w1024.webp', 'layer-in3-w1024.webp', 'layer-in4-w1024.webp', 'layer-b-w1024.webp'];
  const parts = await Promise.all(files.map(async (f) => lay(await fit(board('openfc-lite', f), 380))));
  const step = 44;
  const {width, height} = parts[0].info;
  await save(canvas(width, height + step * (files.length - 1)).composite(parts.map((p, i) => ({input: p.data, left: 0, top: i * step})).reverse()), 'layers');
}

/** A tray of FCs: the batch, with one place lifted out. */
async function tray() {
  const cell = 200;
  const [cols, rows, pick] = [3, 3, [1, 1]];
  const fc = await fit(board('openfc-lite'), 170);
  const dim = await sharp(fc).modulate({saturation: 0.45, brightness: 0.6}).png().toBuffer();
  const at = (c, r) => ({left: c * cell + 15, top: r * cell + 15});
  const cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (c !== pick[0] || r !== pick[1]) cells.push({input: dim, ...at(c, r)});
  const mark = Buffer.from(`<svg width="${cols * cell}" height="${rows * cell}"><rect x="${pick[0] * cell + 6}" y="${pick[1] * cell + 6}" width="${cell - 12}" height="${cell - 12}" fill="none" stroke="${GOLD}" stroke-width="5"/></svg>`);
  const floor = await lay(await canvas(cols * cell, rows * cell).composite([...cells, {input: mark, left: 0, top: 0}]).png().toBuffer());
  const own = await lay(fc);
  // Where the middle of the picked cell lands after laying it down.
  const [x, y] = [(pick[0] + 0.5) * cell, (pick[1] + 0.5) * cell];
  const cx = 0.7071 * x - 0.7071 * y + 0.7071 * rows * cell;
  const cy = 0.4082 * (x + y);
  const lift = 62;
  await save(canvas(floor.info.width, floor.info.height + 40).composite([{input: floor.data, left: 0, top: 40}, {input: own.data, left: Math.round(cx - own.info.width / 2), top: Math.round(cy + 40 - own.info.height / 2 - lift)}]), 'tray');
}

/** The ESC while it is made: bare copper on one side, finished on the other. */
async function made() {
  const n = 560;
  const cut = (points) => Buffer.from(`<svg width="${n}" height="${n}"><polygon points="${points}" fill="#fff"/></svg>`);
  const copper = await sharp(await fit(board('openesc-30x30', 'layer-f-w1024.webp'), n)).ensureAlpha().extractChannel('alpha').toBuffer();
  const gold = await sharp({create: {width: n, height: n, channels: 3, background: '#b98a3c'}}).joinChannel(copper).png().toBuffer();
  const bare = await sharp(gold).composite([{input: cut(`0,0 ${n * 0.62},0 ${n * 0.38},${n} 0,${n}`), blend: 'dest-in'}]).png().toBuffer();
  const done = await sharp(await fit(board('openesc-30x30'), n)).composite([{input: cut(`${n * 0.62},0 ${n},0 ${n},${n} ${n * 0.38},${n}`), blend: 'dest-in'}]).png().toBuffer();
  const line = Buffer.from(`<svg width="${n}" height="${n}"><path d="M${n * 0.62} 0 L${n * 0.38} ${n}" stroke="${GOLD}" stroke-width="3"/></svg>`);
  await save(canvas(n, n).composite([{input: bare}, {input: done}, {input: line}]), 'made');
}

/** Pieces of the box renders. The black ones are lit a little, the page is black too. */
async function pieces() {
  const cut = async (file, [left, top, width, height], name, light = 1) => {
    const part = await sharp(file).extract({left, top, width, height}).png().toBuffer();
    await save(sharp(await trimmed(part)).modulate({brightness: light}).resize({width: 640, height: 520, fit: 'inside', withoutEnlargement: true}), name);
  };
  await cut('public/boxes/openfc-lite/30x30.png', [0, 60, 560, 780], 'bag');
  await cut('public/boxes/openframe/5in.png', [610, 60, 940, 740], 'carbon', 1.7);
  await cut('public/boxes/openframe/5in.png', [170, 1110, 360, 236], 'aluminium', 2);
  await cut('public/boxes/openmotor/2306.png', [0, 0, 640, 623], 'motor');
  await save(sharp(await trimmed('public/boxes/openesc/30x30.png')).resize({width: 900}), 'box-esc');
  await save(sharp('public/testing/photo/drv-04-2026-10-10.webp').extract({left: 180, top: 0, width: 780, height: 650}).resize({width: 720}), 'bench');
  await save(sharp('public/makerspace/workbench.webp').resize(720, 480, {fit: 'cover'}), 'class');
}

/** Every PCB we published, at the same scale: the width of each in mm comes from its drawing. */
async function family() {
  const names = ['openfc-lite', 'openfc-lite-mini', 'openesc-30x30', 'openesc-20x20', 'openrx-gemini', 'openrx-mono', 'openrx-lite-ufl', 'openrx-lite'];
  const sized = async (scale, list) => Promise.all(list.map(async (name) => {
    const [, , w, h] = readFileSync(board(name, 'board.svg'), 'utf8').match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
    const input = await sharp(await trimmed(board(name))).resize(Math.round(w * scale), Math.round(h * scale), {fit: 'fill'}).png().toBuffer();
    return {input, w: Math.round(w * scale), h: Math.round(h * scale)};
  }));
  const row = async (list, scale, gap) => {
    const items = await sized(scale, list);
    const height = Math.max(...items.map((i) => i.h));
    let left = 0;
    const layersOf = items.map((i) => { const at = {input: i.input, left, top: Math.round((height - i.h) / 2)}; left += i.w + gap; return at; });
    return {width: left - gap, height, buffer: await canvas(left - gap, height).composite(layersOf).png().toBuffer()};
  };
  const wide = await row(names, 9, 52);
  await save(sharp(wide.buffer), 'family');
  const [top, bottom] = [await row(names.slice(0, 4), 5.6, 24), await row(names.slice(4), 5.6, 40)];
  await save(canvas(top.width, top.height + bottom.height + 40).composite([{input: top.buffer, left: 0, top: 0}, {input: bottom.buffer, left: Math.round((top.width - bottom.width) / 2), top: top.height + 40}]), 'family-phone');
  const two = await row(names.slice(0, 2), 9, 60);
  await save(sharp(two.buffer), 'two-sizes');
}

await Promise.all([layers(), tray(), made(), pieces(), family()]);
