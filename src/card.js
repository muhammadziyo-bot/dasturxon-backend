// Draws the picture people share: a table with its dishes, in the host's cloth.
import { fileURLToPath } from 'node:url';
import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';
import { dish, emptyPlate, teapot } from './art.js';
import { t as texts } from './messages.js';

const font = (file, name) => GlobalFonts.registerFromPath(fileURLToPath(new URL(`../fonts/${file}`, import.meta.url)), name);
font('YesevaOne-Regular.ttf', 'Yeseva');
font('NotoSans-Bold.ttf', 'Noto'); // for letters Yeseva lacks

const W = 1080, H = 1350;
const TALL = { height: 1920, top: 190 }; // Instagram covers the very top and bottom of a story
const GOLD = '#f0b94a', PAPER = '#fdf6ea', INK = '#2b1218', CARPET = '#4a1022', CARPET_2 = '#6d2238';
const CLOTH = { // the same colours as in frontend/style.css
  atlas: ['#fbf3e4', '#d42a5b', '#f3b52f', '#177f86'],
  lojuvard: ['#eaf3f7', '#1c4fa0', '#35b0bf', '#f0c25a'],
  anor: ['#fbe9e3', '#a3162f', '#ef8354', '#3d7a45'],
};
const TABLE = { x: 90, y: 430, w: 900, h: 790 };
const TOR = { x: 540, y: 548, size: 200 };
const PLACES = [[290, 780], [540, 780], [790, 780], [290, 985], [540, 985], [790, 985]]; // seats 2 to 7

/** Fancy letters become plain ones; emoji and scripts our fonts lack are left out. */
export const cleanName = (name) => name.normalize('NFKC')
  .replace(/[^\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}0-9 .,'’‘ʻʼ"&()_-]/gu, ' ').replace(/\s+/g, ' ').trim();

/** The first seven seats, but the sharer's own is always among them. */
export function choosePlates(guests) {
  const shown = guests.slice(0, PLACES.length + 1);
  const mine = guests.find((g) => g.mine);
  if (mine && !shown.includes(mine)) shown[shown.length - 1] = mine;
  return shown;
}

const images = new Map();
function picture(key, svg) {
  if (!images.has(key)) {
    const sized = svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" ');
    images.set(key, loadImage(Buffer.from(sized)));
  }
  return images.get(key);
}

/** One centred line, made smaller and then cut short if it is too wide. */
function line(ctx, text, y, size, colour, maxWidth = 960) {
  const set = (s) => { ctx.font = `${s}px Yeseva, Noto`; };
  const smallest = size * 0.6;
  for (set(size); size > smallest && ctx.measureText(text).width > maxWidth;) set(size -= 2);
  if (ctx.measureText(text).width > maxWidth) {
    const letters = [...text];
    while (letters.length && ctx.measureText(`${letters.join('')}…`).width > maxWidth) letters.pop();
    text = `${letters.join('')}…`;
  }
  ctx.fillStyle = colour;
  ctx.fillText(text, W / 2, y);
}

/** 42 -> 0:42 */
export const clock = (s) => [...(s >= 3600 ? [Math.floor(s / 3600)] : []), Math.floor(s / 60) % 60, s % 60]
  .map((n, i) => (i ? String(n).padStart(2, '0') : n)).join(':');

function carpet(ctx, height) {
  ctx.fillStyle = CARPET;
  ctx.fillRect(0, 0, W, height);
  ctx.strokeStyle = ctx.fillStyle = CARPET_2;
  ctx.lineWidth = 3;
  const diamond = (x, y, r) => { ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); };
  for (let x = 54; x < W; x += 108) {
    for (let y = 54; y < height + 54; y += 108) {
      diamond(x, y, 45); ctx.stroke();
      diamond(x, y, 24); ctx.stroke();
      diamond(x, y, 9); ctx.fill();
    }
  }
}

function tablecloth(ctx, [cloth, edge, edge2, edge3]) {
  const { x, y, w, h } = TABLE;
  const box = (grow, colour) => { ctx.fillStyle = colour; ctx.beginPath(); ctx.roundRect(x - grow, y - grow, w + grow * 2, h + grow * 2, 14 + grow); ctx.fill(); };
  box(16, edge3); box(9, edge2); box(0, cloth);
  // Woven borders down both sides.
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 14); ctx.clip();
  const bw = 34, bh = 56;
  const triangle = (colour, ...p) => { ctx.fillStyle = colour; ctx.beginPath(); p.forEach(([a, b]) => ctx.lineTo(a, b)); ctx.fill(); };
  for (const left of [x, x + w - bw]) {
    for (let top = y; top < y + h; top += bh) {
      const mid = [left + bw / 2, top + bh / 2];
      const a = [left, top], b = [left + bw, top], c = [left + bw, top + bh], d = [left, top + bh];
      triangle(edge, a, b, mid); triangle(edge2, b, c, mid); triangle(edge, c, d, mid); triangle(edge3, d, a, mid);
    }
  }
  ctx.restore();
}

/** A free seat (no guest) is a plate with a question mark: who will sit here? */
async function place(ctx, guest, x, y, size) {
  const id = guest?.dish ?? 'non';
  const image = await (guest ? picture(id, dish(id)) : picture('empty', emptyPlate));
  if (guest?.mine) { ctx.fillStyle = GOLD; ctx.beginPath(); ctx.arc(x, y, size / 2 + 9, 0, 7); ctx.fill(); }
  ctx.save();
  ctx.shadowColor = '#0005'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 8;
  ctx.drawImage(image, x - size / 2, y - size / 2, size, size);
  ctx.restore();
  if (!guest) {
    ctx.font = `${size * 0.46}px Yeseva`;
    ctx.fillStyle = '#a3162f';
    ctx.fillText('?', x, y);
  }
}

/** `score` is missing when the host shares their own table. Returns a JPEG. */
export async function drawCard({ bot, host, sharer, cloth, score, time, guests, tall = false }) {
  const t = texts.card;
  const canvas = createCanvas(W, tall ? TALL.height : H);
  const ctx = canvas.getContext('2d');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  carpet(ctx, canvas.height);
  if (tall) ctx.translate(0, TALL.top);

  const invite = score === undefined;
  if (invite) {
    line(ctx, t.ask, 130, 92, GOLD);
    line(ctx, t.whose(cleanName(host)), 245, 60, PAPER);
    line(ctx, t.free, 335, 44, GOLD);
  } else {
    line(ctx, `${score}/10${time === undefined ? '' : ` · ${clock(time)}`}`, 115, 150, GOLD);
    line(ctx, t.whose(cleanName(host)), 255, 64, PAPER);
    line(ctx, t.dare(cleanName(sharer)), 340, 46, GOLD);
  }

  tablecloth(ctx, CLOTH[cloth] ?? CLOTH.atlas);
  const plates = choosePlates(guests);
  await place(ctx, plates[0], TOR.x, TOR.y, TOR.size);
  for (const [i, [x, y]] of PLACES.entries()) await place(ctx, plates[i + 1], x, y, 176);
  ctx.drawImage(await picture('teapot', teapot), 480, 1088, 120, 120);

  // The label sits on the table's edge, above the seat of honour.
  ctx.font = '38px Yeseva, Noto';
  const width = ctx.measureText(t.tor).width + 48;
  ctx.fillStyle = GOLD;
  ctx.beginPath(); ctx.roundRect(W / 2 - width / 2, 392, width, 54, 14); ctx.fill();
  line(ctx, t.tor, 419, 38, INK);

  if (tall) { // where people put Instagram's link sticker
    ctx.fillStyle = '#0005'; ctx.strokeStyle = GOLD; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.roundRect(270, 1268, 540, 96, 24); ctx.fill();
    ctx.setLineDash([14, 10]); ctx.stroke(); ctx.setLineDash([]);
    line(ctx, t.link, 1316, 42, PAPER);
  }
  line(ctx, `@${bot}`, tall ? 1420 : 1290, 42, PAPER);
  return canvas.encode('jpeg', 88);
}
