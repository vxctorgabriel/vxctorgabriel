// Desenha os cards do perfil (claro e escuro) em profile/cards/ e escreve o README.md.
// Uso: node profile/render.mjs
import { readFile, writeFile, mkdir, access, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const cardsDir = path.join(here, 'cards');
const config = JSON.parse(await readFile(path.join(here, 'config.json'), 'utf8'));
// "dark" ou "light": o perfil fica sempre nesse tema. "auto": segue o tema de quem visita.
const THEME = config.theme ?? 'auto';
const MODES = THEME === 'auto' ? ['light', 'dark'] : [THEME];

const exists = (p) => access(p).then(() => true, () => false);

// ---------- utilidades ----------

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function rng(seed) {
  let a = typeof seed === 'number' ? seed : [...String(seed)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hexToRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbToHex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
const mix = (a, b, t) => {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  return rgbToHex(A.map((v, i) => v + (B[i] - v) * t));
};
function ramp(stops, n) {
  return Array.from({ length: n }, (_, k) => {
    const t = (k / (n - 1)) * (stops.length - 1);
    const i = Math.min(Math.floor(t), stops.length - 2);
    return mix(stops[i], stops[i + 1], t - i);
  });
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const fmtDate = (iso, withYear = true) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ''}`;
};
const fmtMonth = (iso) => {
  const [y, m] = iso.slice(0, 10).split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
};
const fmtNum = (n) => n.toLocaleString('pt-BR');
const shortHash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 7);
const r1 = (v) => Math.round(v * 10) / 10;

// ---------- dados ----------

let data = null;
try {
  data = JSON.parse(await readFile(path.join(here, 'data', 'github.json'), 'utf8'));
} catch {
  data = null;
}
const SAMPLE = !data;
if (SAMPLE) {
  console.log('Sem profile/data/github.json: usando dados de exemplo (marcados nos cards).');
  data = sampleData();
}

function sampleData() {
  const rand = rng(2026);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - 364);
  start.setUTCDate(start.getUTCDate() - start.getUTCDay());
  const calendar = [];
  let active = 0.35;
  for (let d = new Date(start); d <= today; d.setUTCDate(d.getUTCDate() + 1)) {
    if (rand() < 0.08) active = 0.15 + rand() * 0.75;
    const on = rand() < active;
    calendar.push({ date: d.toISOString().slice(0, 10), count: on ? 1 + Math.floor(rand() * rand() * 12) : 0 });
  }
  // uma sequência mais longa para o exemplo ter o que destacar
  for (let i = 250; i < 271; i++) calendar[i].count ||= 1 + Math.floor(rand() * 4);
  return {
    login: config.username,
    createdAt: '2024-03-01T00:00:00Z',
    avatar: null,
    stats: { commits: 184, prs: 6, issues: 4, stars: 3, repos: 9, followers: 5 },
    languages: [
      { name: 'Python', size: 61 },
      { name: 'JavaScript', size: 24 },
      { name: 'HTML', size: 9 },
      { name: 'CSS', size: 6 },
    ],
    calendar,
    calendarTotal: calendar.reduce((s, d) => s + d.count, 0),
    allDays: calendar,
  };
}

function streaks(days) {
  let longest = { len: 0, start: null, end: null };
  let run = 0;
  let runStart = null;
  for (const d of days) {
    if (d.count > 0) {
      if (run === 0) runStart = d.date;
      run++;
      if (run > longest.len) longest = { len: run, start: runStart, end: d.date };
    } else run = 0;
  }
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--; // hoje ainda pode não ter contribuição
  let current = { len: 0, start: null, end: null };
  if (i >= 0 && days[i].count > 0) {
    current.end = days[i].date;
    while (i >= 0 && days[i].count > 0) {
      current.len++;
      current.start = days[i].date;
      i--;
    }
  }
  return { longest, current };
}

// ---------- fonte ----------

const fontDir = path.join(root, 'node_modules', '@fontsource', 'jetbrains-mono', 'files');
const fontFiles = {
  400: await readFile(path.join(fontDir, 'jetbrains-mono-latin-400-normal.woff2')),
  700: await readFile(path.join(fontDir, 'jetbrains-mono-latin-700-normal.woff2')),
};
const fontCache = new Map();
async function fontCss(text) {
  const chars = [...new Set(text)].sort().join('') || ' ';
  if (fontCache.has(chars)) return fontCache.get(chars);
  let css = '';
  for (const w of [400, 700]) {
    const buf = await subsetFont(fontFiles[w], chars, { targetFormat: 'woff2' });
    css += `@font-face{font-family:'JBM';font-weight:${w};src:url(data:font/woff2;base64,${buf.toString('base64')}) format('woff2')}`;
  }
  fontCache.set(chars, css);
  return css;
}
function textOf(svgBody) {
  let out = '';
  for (const m of svgBody.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)) {
    out += m[1]
      .replace(/<[^>]+>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&');
  }
  return out;
}

// ---------- animação ----------
// Cada elemento tem keyframes próprios do seu "atraso": aparece, fica até 88% do ciclo,
// some junto com o resto e o ciclo recomeça. O estilo base é o card pronto,
// então sem animação (prefers-reduced-motion) fica só o resultado final.

const HIDDEN = {
  pop: 'opacity:0;transform:scale(.2)',
  fade: 'opacity:0',
  drop: 'opacity:0;transform:translateY(-70px)',
  flip: 'opacity:0;transform:scaleX(0)',
  rise: 'opacity:0;transform:translateY(8px)',
};
const SHOWN = {
  pop: 'opacity:1;transform:scale(1)',
  fade: 'opacity:1',
  drop: 'opacity:1;transform:translateY(0)',
  flip: 'opacity:1;transform:scaleX(1)',
  rise: 'opacity:1;transform:translateY(0)',
};

class Anim {
  constructor(T) {
    this.T = T;
    this.rules = new Map();
    this.extra = '';
  }
  cls(kind, delay, dur = 0.4) {
    const d = Math.round(delay * 20) / 20; // passos de 50 ms
    const s = r1((d / this.T) * 100);
    const e = r1(Math.min(s + (dur / this.T) * 100, 84));
    const name = `${kind[0]}${String(s).replace('.', '_')}`;
    if (!this.rules.has(name)) {
      this.rules.set(
        name,
        `@keyframes ${name}{0%,${s}%{${HIDDEN[kind]}}${e}%,88%{${SHOWN[kind]}}93%,100%{${HIDDEN[kind]}}}` +
          `.${name}{animation:${name} ${this.T}s cubic-bezier(.2,.7,.3,1) infinite}`,
      );
    }
    return `a ${name}`;
  }
  pct(sec) {
    return r1((sec / this.T) * 100);
  }
  css() {
    return [...this.rules.values()].join('') + this.extra;
  }
}

// ---------- ícones ----------

const LINE_ICONS = {
  code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01" stroke-width="2.6"/>',
  linkedin: '<path d="M3 3h18v18H3z"/><path d="M7.5 10.5v6M7.5 7.5v.01M11 16.5v-6M11 13.5c0-2 1.3-3 2.8-3s2.7 1 2.7 3v3"/>',
  mail: '<path d="M3 6h18v12H3z"/><path d="M3 7l9 6.5L21 7"/>',
  square: '<path d="M4 4h16v16H4z"/>',
};

function icon(spec, x, y, size, color) {
  const s = size / 24;
  if (!spec.startsWith('line:')) {
    const key = 'si' + spec[0].toUpperCase() + spec.slice(1);
    const si = simpleIcons[key];
    if (si) return `<path transform="translate(${x} ${y}) scale(${r1(s * 100) / 100})" d="${si.path}" fill="${color}"/>`;
    console.log(`simple-icons não tem "${spec}": desenhando um ícone de linha.`);
  }
  const body = LINE_ICONS[spec.replace('line:', '')] ?? LINE_ICONS.square;
  return `<g transform="translate(${x} ${y}) scale(${r1(s * 100) / 100})" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</g>`;
}

// ---------- moldura do card ----------

function sampleTag(c, w) {
  if (!SAMPLE) return '';
  const label = 'dados de exemplo';
  const tw = label.length * 7.8 + 30;
  const x = w - tw - 20;
  return `<g><rect x="${x}" y="18" width="${tw}" height="24" rx="6" fill="none" stroke="${c.border}"/><rect x="${x + 9}" y="26" width="8" height="8" rx="2" fill="${c.levels[3]}"/><text x="${x + 23}" y="34.5" font-size="13" fill="${c.secondary}">${label}</text></g>`;
}

async function svg({ w, h, mode, title, body, anim }) {
  const c = config.colors[mode];
  const font = await fontCss(textOf(body));
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">` +
    `<title>${esc(title)}</title>` +
    `<style>${font}text{font-family:'JBM',ui-monospace,SFMono-Regular,Menlo,monospace}.a{transform-box:fill-box;transform-origin:center}${anim.css()}@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>` +
    `<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="12" fill="${c.card}" stroke="${c.border}"/>` +
    body +
    `</svg>`
  );
}

// ---------- 1. cabeçalho ----------

const FONT5x7 = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.####', '#....', '#....', '#.###', '#...#', '#...#', '.####'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '#####'],
  J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['#...#', '#...#', '#...#', '#####', '....#', '....#', '....#'],
  5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  9: ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
  '-': ['.....', '.....', '.....', '.###.', '.....', '.....', '.....'],
};

function nameMask(name) {
  const letters = [...name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()].slice(0, 8);
  const cols = letters.length * 6 - 1;
  const on = new Set();
  letters.forEach((ch, li) => {
    const g = FONT5x7[ch] ?? FONT5x7[' '];
    g.forEach((row, y) => [...row].forEach((v, x) => v === '#' && on.add(`${li * 6 + x},${y}`)));
  });
  return { cols, on };
}

// Rosto em ASCII: ASCII_COLS x ASCII_ROWS células. Cada caractere em monoespaçada tem
// 0.6em de largura, então a célula é 6x9 px e a grade inteira continua quadrada (360x360).
const ASCII_COLS = 60;
const ASCII_ROWS = 40;
const ASCII_CW = 6; // largura da célula = avanço da JetBrains Mono em 10px
const ASCII_LH = 9; // altura da linha
const ASCII_FONT = 10;
// do mais leve ao mais denso; o fundo fica vazio
const ASCII_RAMP = '.:-=+*#%@';

// Rosto: grade ASCII_ROWS x ASCII_COLS de brilho 0..1 (equalizado), ou -1 para fundo.
async function faceGrid() {
  const candidates = [];
  if (config.photo) candidates.push(path.resolve(root, config.photo));
  if (data.avatar) candidates.push(path.join(here, 'data', data.avatar));
  for (const file of candidates) {
    if (await exists(file)) {
      try {
        return { grid: await faceFromImage(file), source: path.relative(root, file) };
      } catch (err) {
        console.log(`Não consegui ler ${file}: ${err.message}`);
      }
    }
  }
  return { grid: asciiPerson(), source: null };
}

async function faceFromImage(file) {
  const W = ASCII_COLS;
  const N = ASCII_ROWS;
  let img = sharp(file).rotate();
  if (config.photoCrop) img = img.extract(config.photoCrop); // { left, top, width, height }, opcional
  // recorta um quadrado e só depois estica para a grade, que tem células mais altas que largas
  const square = await img
    .resize(N * 6, N * 6, { fit: 'cover', position: sharp.strategy.attention })
    .removeAlpha()
    .toBuffer();
  let small = sharp(square).resize(W, N, { fit: 'fill' }).removeAlpha();
  // "photoInvert": true troca claro por escuro (bom para arte em preto e branco, como mangá)
  if (config.photoInvert) small = small.negate({ alpha: false });
  const { data: buf } = await small.raw().toBuffer({ resolveWithObject: true });
  const px = (x, y) => [buf[(y * W + x) * 3], buf[(y * W + x) * 3 + 1], buf[(y * W + x) * 3 + 2]];
  // cor de fundo = a cor mais comum na borda da imagem
  const border = [];
  for (let x = 0; x < W; x++) border.push(px(x, 0), px(x, N - 1));
  for (let y = 1; y < N - 1; y++) border.push(px(0, y), px(W - 1, y));
  const bucket = (c) => c.map((v) => v >> 5).join(',');
  const counts = new Map();
  for (const c of border) counts.set(bucket(c), (counts.get(bucket(c)) ?? 0) + 1);
  const [top, topCount] = [...counts].sort((a, b) => b[1] - a[1])[0];
  const same = border.filter((c) => bucket(c) === top);
  const bg = [0, 1, 2].map((i) => same.reduce((s, c) => s + c[i], 0) / same.length);
  const plain = topCount / border.length >= 0.5; // só trata como fundo liso se dominar a borda
  const isBg = (x, y) => {
    const c = px(x, y);
    return Math.hypot(c[0] - bg[0], c[1] - bg[1], c[2] - bg[2]) < 38;
  };
  const empty = new Set();
  if (plain) {
    const queue = [];
    for (let i = 0; i < W; i++) queue.push([i, 0], [i, N - 1]);
    for (let i = 0; i < N; i++) queue.push([0, i], [W - 1, i]);
    while (queue.length) {
      const [x, y] = queue.pop();
      const k = `${x},${y}`;
      if (x < 0 || y < 0 || x >= W || y >= N || empty.has(k) || !isBg(x, y)) continue;
      empty.add(k);
      queue.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
  }
  const lum = (x, y) => {
    const [r, g, b] = px(x, y);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const fg = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < W; x++) if (!empty.has(`${x},${y}`)) fg.push(lum(x, y));
  fg.sort((a, b) => a - b);
  // brilho equalizado: fração dos pixels do rosto mais escuros que este
  const rank = (l) => {
    let lo = 0;
    let hi = fg.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (fg[mid] < l) lo = mid + 1;
      else hi = mid;
    }
    return fg.length ? Math.min(lo / fg.length, 0.999) : 0.5;
  };
  const grid = [];
  for (let y = 0; y < N; y++) {
    const row = [];
    for (let x = 0; x < W; x++) row.push(empty.has(`${x},${y}`) ? -1 : rank(lum(x, y)));
    grid.push(row);
  }
  return grid;
}

// Sem foto: o boneco de 40x40 níveis 0..6, reamostrado para a grade ASCII.
function asciiPerson() {
  const base = basePerson();
  return Array.from({ length: ASCII_ROWS }, (_, y) =>
    Array.from({ length: ASCII_COLS }, (_, x) => {
      const v = base[Math.floor((y * 40) / ASCII_ROWS)][Math.floor((x * 40) / ASCII_COLS)];
      return v < 0 ? -1 : (v + 0.5) / 7;
    }),
  );
}

function basePerson() {
  const N = 40;
  const grid = [];
  for (let y = 0; y < N; y++) {
    const row = [];
    for (let x = 0; x < N; x++) {
      const hx = (x + 0.5 - 20) / 8.6;
      const hy = (y + 0.5 - 16) / 9.6;
      const head = hx * hx + hy * hy <= 1;
      const bx = (x + 0.5 - 20) / 16;
      const by = (y + 0.5 - 42) / 13;
      const body = bx * bx + by * by <= 1 && y < 40;
      const neck = x >= 17 && x <= 22 && y >= 24 && y <= 29;
      let v = -1;
      if (body) v = 2 + (x < 20 ? 0 : 1) - (y > 35 ? 1 : 0);
      if (neck) v = 3;
      if (head) {
        v = 5 - (hx > 0.35 ? 1 : 0) + (hx < -0.4 && hy < 0 ? 1 : 0);
        if (hy < -0.35 + 0.12 * Math.sin(x * 1.3)) v = 1; // cabelo
        if (y === 16 && (x === 16 || x === 17 || x === 22 || x === 23)) v = 0; // olhos
        if (y === 21 && x >= 18 && x <= 21) v = 2; // boca
      }
      row.push(Math.max(-1, Math.min(6, v)));
    }
    grid.push(row);
  }
  return grid;
}

const face = await faceGrid();
console.log(face.source ? `Rosto: redesenhado em ASCII a partir de ${face.source}.` : 'Rosto: sem foto, usando o ícone em ASCII.');

async function cardHeader(mode) {
  const c = config.colors[mode];
  const L = c.levels;
  const W = 1280;
  const H = 420;
  const anim = new Anim(12);
  const shades =
    mode === 'light'
      ? ramp(['#4A0508', '#9A0B10', '#E1141A', '#F08A80', '#F7C6BF'], 7)
      : ramp(['#4A0A0E', '#9A1218', '#E1141A', '#FF5A5E', '#FFC2C0'], 7);
  let b = '';
  // rosto em ASCII: uma linha de texto por fileira, impressa de cima para baixo como num terminal.
  // A cor segue o brilho; o caractere segue a "tinta" (no tema escuro, claro = denso).
  const fx = 46;
  const fy = 30;
  face.grid.forEach((row, y) => {
    let spans = '';
    let run = null;
    const flush = () => {
      // um x por caractere: a grade fica certa mesmo se a fonte cair para outra não monoespaçada
      if (run) {
        const xs = [...run.chars].map((_, i) => fx + (run.x + i) * ASCII_CW).join(' ');
        spans += `<tspan x="${xs}" fill="${run.fill}">${esc(run.chars)}</tspan>`;
      }
      run = null;
    };
    row.forEach((v, x) => {
      if (v < 0) return flush();
      const fill = shades[Math.min(6, Math.floor(v * 7))];
      const ink = mode === 'dark' ? v : 1 - v;
      const ch = ASCII_RAMP[Math.min(ASCII_RAMP.length - 1, Math.floor(ink * ASCII_RAMP.length))];
      if (run && run.fill === fill && run.x + run.chars.length === x) run.chars += ch;
      else {
        flush();
        run = { x, fill, chars: ch };
      }
    });
    flush();
    if (spans)
      b += `<text class="${anim.cls('fade', y * 0.045, 0.25)}" y="${fy + y * ASCII_LH + 8}" font-size="${ASCII_FONT}" font-weight="700">${spans}</text>`;
  });
  // nome em 5x7 sobre um "gráfico de contribuições"
  const { cols: nameCols, on } = nameMask(config.shortName);
  const GC = 52;
  const GR = 11;
  const gp = 14.5;
  const gs = 12;
  const gx = 470;
  const gy = 52;
  const ox = Math.floor((GC - nameCols) / 2);
  const oy = 2;
  const rand = rng(config.username);
  const bgLevels = mode === 'light' ? [0, 0, 0, 0, 0, 0, 0, 1, 1, 2] : [0, 0, 0, 0, 0, 0, 1, 1, 1, 2];
  for (let y = 0; y < GR; y++)
    for (let x = 0; x < GC; x++) {
      const lvl = bgLevels[Math.floor(rand() * bgLevels.length)];
      b += `<rect class="${anim.cls('pop', x * 0.014 + rand() * 0.25)}" x="${r1(gx + x * gp)}" y="${r1(gy + y * gp)}" width="${gs}" height="${gs}" rx="2.5" fill="${L[lvl]}"/>`;
    }
  const nameFill = mode === 'light' ? L[3] : L[4];
  let clip = '';
  for (const k of on) {
    const [x, y] = k.split(',').map(Number);
    const X = r1(gx + (x + ox) * gp);
    const Y = r1(gy + (y + oy) * gp);
    b += `<rect class="${anim.cls('pop', 1.1 + x * 0.055)}" x="${X}" y="${Y}" width="${gs}" height="${gs}" rx="2.5" fill="${nameFill}"/>`;
    clip += `<rect x="${X}" y="${Y}" width="${gs}" height="${gs}" rx="2.5"/>`;
  }
  // brilho suave que passa pelo nome
  const sweepW = 170;
  const travel = GC * gp + sweepW + 40;
  b += `<defs><clipPath id="nm">${clip}</clipPath><linearGradient id="sw" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".6"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`;
  b += `<g clip-path="url(#nm)"><rect class="sw" x="${gx - sweepW - 20}" y="${gy}" width="${sweepW}" height="${GR * gp}" fill="url(#sw)" opacity="0"/></g>`;
  const s0 = anim.pct(4.3);
  const s1 = anim.pct(6.3);
  anim.extra += `@keyframes swp{0%,${s0}%{opacity:0;transform:translateX(0)}${r1(s0 + 1)}%{opacity:1}${r1(s1 - 1)}%{opacity:1}${s1}%,100%{opacity:0;transform:translateX(${travel}px)}}.sw{animation:swp 12s ease-in-out infinite}`;
  // cargo e local
  const ty = gy + GR * gp + 58;
  b += `<text class="${anim.cls('rise', 0.5)}" x="${gx}" y="${ty}" font-size="25" font-weight="700" fill="${c.text}">${esc(config.role)}</text>`;
  b += `<g class="${anim.cls('rise', 0.7)}"><rect x="${gx}" y="${ty + 26}" width="12" height="12" rx="2.5" fill="${L[3]}"/><text x="${gx + 22}" y="${ty + 37}" font-size="18" fill="${c.secondary}">${esc(config.location)}</text></g>`;
  b += `<text class="${anim.cls('rise', 0.9)}" x="${gx}" y="${ty + 72}" font-size="16" fill="${c.secondary}">${esc(config.fullName)} · @${esc(config.username)}</text>`;
  return svg({ w: W, h: H, mode, title: `${config.fullName}: ${config.role}, ${config.location}`, body: b, anim });
}

// ---------- 2. about (git log --graph) ----------

async function cardAbout(mode) {
  const c = config.colors[mode];
  const L = c.levels;
  const accent = L[4];
  const anim = new Anim(12);
  let usesSample = false;
  const entries = config.about
    .map((e) => {
      let date = e.date;
      if (date === 'auto') {
        if (!data.createdAt) return null;
        date = fmtMonth(data.createdAt);
        usesSample = SAMPLE;
      }
      return { ...e, date };
    })
    .filter(Boolean);
  const W = 1280;
  const rowH = 80;
  const top = 112;
  const H = top + (entries.length - 1) * rowH + 70;
  let b = '';
  b += [L[2], L[3], L[4]].map((f, i) => `<rect x="${28 + i * 20}" y="24" width="12" height="12" rx="3" fill="${f}"/>`).join('');
  b += `<text x="96" y="35" font-size="15" fill="${c.secondary}">~/${esc(config.username)} $ git log --graph</text>`;
  b += `<path d="M0 58.5H${W}" stroke="${c.border}"/>`;
  if (usesSample) b += sampleTag(c, W).replace(/y="18"/, 'y="16"').replace(/y="26"/, 'y="24"').replace(/y="34.5"/, 'y="32.5"');
  const lx = 58;
  const len = (entries.length - 1) * rowH;
  if (len > 0) {
    b += `<path class="br" d="M${lx} ${top}V${top + len}" stroke="${L[3]}" stroke-width="3" stroke-dasharray="${len}" stroke-dashoffset="0"/>`;
    const e0 = anim.pct(0.3);
    const e1 = anim.pct(0.3 + (entries.length - 1) * 0.55);
    anim.extra += `@keyframes brd{0%,${e0}%{stroke-dashoffset:${len}}${e1}%,88%{stroke-dashoffset:0}93%,100%{stroke-dashoffset:${len}}}.br{animation:brd 12s linear infinite}`;
  }
  entries.forEach((e, i) => {
    const y = top + i * rowH;
    const d = 0.3 + i * 0.55;
    b += `<rect class="${anim.cls('pop', d)}" x="${lx - 8}" y="${y - 8}" width="16" height="16" rx="3.5" fill="${i === 0 ? accent : c.card}" stroke="${accent}" stroke-width="3"/>`;
    const head = i === 0 ? `<tspan font-weight="700" fill="${accent}">(HEAD -&gt; main)</tspan> ` : '';
    b += `<g class="${anim.cls('rise', d + 0.12)}">`;
    b += `<text x="90" y="${y + 6}" font-size="18"><tspan fill="${accent}">${shortHash(e.message)}</tspan> ${head}<tspan fill="${c.text}" font-weight="700">${esc(e.message)}</tspan></text>`;
    b += `<text x="${W - 40}" y="${y + 6}" font-size="15" text-anchor="end" fill="${c.secondary}">${esc(e.date)}</text>`;
    if (e.body) b += `<text x="${90 + 8 * 10.8}" y="${y + 33}" font-size="15" fill="${c.secondary}">${esc(e.body)}</text>`;
    b += `</g>`;
  });
  return svg({
    w: W,
    h: H,
    mode,
    title: 'Sobre mim, em formato de git log: ' + entries.map((e) => `${e.message} (${e.date})`).join('; '),
    body: b,
    anim,
  });
}

// ---------- 3. stack ----------

async function cardStack(mode) {
  const c = config.colors[mode];
  const L = c.levels;
  const anim = new Anim(12);
  const items = config.stack.slice(0, 16);
  const per = 8;
  const tile = 132;
  const gap = 14;
  const x0 = (1280 - (per * tile + (per - 1) * gap)) / 2;
  const y0 = 88;
  const rows = Math.ceil(items.length / per);
  const W = 1280;
  const H = y0 + rows * tile + (rows - 1) * gap + 36;
  let b = `<text x="${x0}" y="56" font-size="26" font-weight="700" fill="${c.text}">Stack</text>`;
  b += `<text x="${x0 + 100}" y="56" font-size="15" fill="${c.secondary}">$ cat ferramentas.txt</text>`;
  items.forEach((it, i) => {
    const col = i % per;
    const row = Math.floor(i / per);
    const x = x0 + col * (tile + gap);
    const y = y0 + row * (tile + gap);
    b += `<g class="${anim.cls('flip', 0.3 + i * 0.13, 0.45)}">`;
    b += `<rect x="${x}" y="${y}" width="${tile}" height="${tile}" rx="10" fill="${L[0]}" stroke="${c.border}"/>`;
    b += `<rect x="${x + 10}" y="${y + 10}" width="8" height="8" rx="2" fill="${L[3]}"/>`;
    b += icon(it.icon, x + (tile - 44) / 2, y + 28, 44, c.text);
    b += `<text x="${x + tile / 2}" y="${y + 106}" font-size="15" text-anchor="middle" fill="${c.text}">${esc(it.name)}</text>`;
    b += `</g>`;
  });
  return svg({ w: W, h: H, mode, title: 'Stack: ' + items.map((i) => i.name).join(', '), body: b, anim });
}

// ---------- 4. estatísticas ----------

async function cardStats(mode) {
  const c = config.colors[mode];
  const L = c.levels;
  const anim = new Anim(12);
  const W = 630;
  const H = 380;
  const s = data.stats;
  const items = [
    ['Commits', s.commits],
    ['PRs', s.prs],
    ['Issues', s.issues],
    ['Estrelas', s.stars],
    ['Repos', s.repos],
  ];
  const maxN = Math.max(9, ...items.map((i) => i[1]));
  const MAXB = 12;
  const blocks = (n) => (n <= 0 ? 0 : Math.max(1, Math.round((MAXB * Math.log10(n + 1)) / Math.log10(maxN + 1))));
  let b = `<text x="30" y="52" font-size="24" font-weight="700" fill="${c.text}">Estatísticas</text>`;
  b += sampleTag(c, W);
  const base = 312;
  const p = 13;
  const sq = 11;
  items.forEach(([label, n], i) => {
    const cx = 75 + i * 120;
    const k = blocks(n);
    const t0 = 0.3 + i * 0.35;
    b += `<path d="M${cx - 30} ${base + 4.5}H${cx + 30}" stroke="${c.border}" stroke-width="2"/>`;
    for (let r = 0; r < k; r++) {
      const fill = r < 4 ? L[2] : r < 8 ? L[3] : L[4];
      const y = base - (r + 1) * p;
      b += `<g class="${anim.cls('drop', t0 + r * 0.07, 0.35)}">`;
      for (let q = 0; q < 3; q++) b += `<rect x="${cx - 18.5 + q * p}" y="${y}" width="${sq}" height="${sq}" rx="2.2" fill="${fill}"/>`;
      b += `</g>`;
    }
    const topY = base - k * p - 14;
    b += `<text class="${anim.cls('rise', t0 + k * 0.07 + 0.1)}" x="${cx}" y="${topY}" font-size="22" font-weight="700" text-anchor="middle" fill="${c.text}">${fmtNum(n)}</text>`;
    b += `<text x="${cx}" y="${base + 34}" font-size="14" text-anchor="middle" fill="${c.secondary}">${label}</text>`;
  });
  return svg({
    w: W,
    h: H,
    mode,
    title: 'Estatísticas do GitHub: ' + items.map(([l, n]) => `${l} ${n}`).join(', ') + (SAMPLE ? ' (dados de exemplo)' : ''),
    body: b,
    anim,
  });
}

// ---------- 5. linguagens ----------

function languageShares() {
  const total = data.languages.reduce((s, l) => s + l.size, 0) || 1;
  let list = data.languages.slice(0, 4).map((l) => ({ name: l.name, v: (l.size / total) * 100 }));
  const rest = 100 - list.reduce((s, l) => s + l.v, 0);
  if (data.languages.length > 4 && rest > 0.01) list.push({ name: 'Outros', v: rest });
  // maior resto: soma exatamente 100 quadrados
  const floors = list.map((l) => ({ ...l, n: Math.floor(l.v), r: l.v - Math.floor(l.v) }));
  let left = 100 - floors.reduce((s, l) => s + l.n, 0);
  [...floors].sort((a, b) => b.r - a.r).forEach((l) => {
    if (left > 0) {
      l.n++;
      left--;
    }
  });
  return floors.filter((l) => l.n > 0);
}

async function cardLanguages(mode) {
  const c = config.colors[mode];
  const L = c.levels;
  const anim = new Anim(12);
  const W = 630;
  const H = 380;
  const colors = mode === 'light' ? [L[4], L[3], L[2], L[1], c.secondary] : [L[4], L[3], L[2], L[1], c.secondary];
  const langs = languageShares().map((l, i) => ({ ...l, color: l.name === 'Outros' ? c.secondary : colors[i] }));
  let b = `<text x="30" y="52" font-size="24" font-weight="700" fill="${c.text}">Linguagens</text>`;
  b += sampleTag(c, W);
  const p = 26;
  const sq = 22;
  const x0 = 30;
  const y0 = 84;
  const cells = langs.flatMap((l) => Array(l.n).fill(l.color));
  for (let i = 0; i < 100; i++) {
    const x = x0 + (i % 10) * p;
    const y = y0 + Math.floor(i / 10) * p;
    b += `<rect x="${x}" y="${y}" width="${sq}" height="${sq}" rx="3.5" fill="${L[0]}"/>`;
    if (cells[i]) b += `<rect class="${anim.cls('pop', 0.3 + i * 0.026, 0.3)}" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="3.5" fill="${cells[i]}"/>`;
  }
  langs.forEach((l, i) => {
    const y = 112 + i * 44;
    b += `<g class="${anim.cls('rise', 0.4 + i * 0.15)}"><rect x="330" y="${y - 14}" width="16" height="16" rx="3.5" fill="${l.color}"/>`;
    b += `<text x="358" y="${y}" font-size="17" fill="${c.text}">${esc(l.name)}</text>`;
    b += `<text x="600" y="${y}" font-size="17" font-weight="700" text-anchor="end" fill="${c.text}">${l.n}%</text></g>`;
  });
  b += `<text x="330" y="${y0 + 10 * p - 4}" font-size="13" fill="${c.secondary}">1 quadrado = 1%</text>`;
  return svg({
    w: W,
    h: H,
    mode,
    title: 'Linguagens: ' + langs.map((l) => `${l.name} ${l.n}%`).join(', ') + (SAMPLE ? ' (dados de exemplo)' : ''),
    body: b,
    anim,
  });
}

// ---------- 6. sequência ----------

async function cardStreak(mode) {
  const c = config.colors[mode];
  const L = c.levels;
  const T = 14;
  const anim = new Anim(T);
  const W = 1280;
  const H = 300;
  const cal = data.calendar;
  const all = data.allDays?.length ? data.allDays : cal;
  const { longest, current } = streaks(all);
  const total = data.calendarTotal ?? cal.reduce((s, d) => s + d.count, 0);
  const nz = cal.map((d) => d.count).filter((n) => n > 0).sort((a, b) => a - b);
  const q = (f) => nz[Math.floor(f * (nz.length - 1))] ?? 1;
  const cuts = [q(0.25), q(0.5), q(0.75)];
  const level = (n) => (n <= 0 ? 0 : 1 + cuts.filter((t) => n > t).length);
  const firstDow = new Date(cal[0].date + 'T00:00:00Z').getUTCDay();
  const p = 15;
  const sq = 12;
  const x0 = 40;
  const y0 = 104;
  let b = `<text x="40" y="54" font-size="24" font-weight="700" fill="${c.text}">Contribuições</text>`;
  b += sampleTag(c, W);
  let lastMonth = -1;
  const pos = new Map();
  cal.forEach((d, i) => {
    const k = i + firstDow;
    const col = Math.floor(k / 7);
    const row = k % 7;
    const x = x0 + col * p;
    const y = y0 + row * p;
    pos.set(d.date, [x, y]);
    const m = Number(d.date.slice(5, 7)) - 1;
    if (row === 0 && m !== lastMonth && col < 52) {
      lastMonth = m;
      b += `<text x="${x}" y="${y0 - 10}" font-size="12" fill="${c.secondary}">${MONTHS[m]}</text>`;
    } else if (i === 0) lastMonth = m;
    b += `<rect class="${anim.cls('pop', col * 0.028)}" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="2.5" fill="${L[level(d.count)]}"/>`;
  });
  // destaque da maior sequência, um dia de cada vez
  let hl = [];
  const range = (s) => (s.start ? all.filter((d) => d.date >= s.start && d.date <= s.end).map((d) => d.date) : []);
  hl = range(longest).filter((d) => pos.has(d));
  if (!hl.length) hl = range(current).filter((d) => pos.has(d));
  const step = Math.min(0.15, 5 / Math.max(hl.length, 1));
  const hlFill = mode === 'light' ? L[3] : L[4];
  hl.forEach((d, i) => {
    const [x, y] = pos.get(d);
    b += `<rect class="${anim.cls('pop', 2 + i * step, 0.25)}" x="${x - 1}" y="${y - 1}" width="${sq + 2}" height="${sq + 2}" rx="3" fill="${hlFill}" stroke="${c.text}" stroke-width="1.5"/>`;
  });
  const lastCol = Math.floor((cal.length - 1 + firstDow) / 7);
  const gEnd = x0 + lastCol * p + sq;
  const ly = y0 + 7 * p + 24;
  let lx = gEnd - 5 * p;
  b += `<text x="${lx - 10}" y="${ly + 10}" font-size="12" text-anchor="end" fill="${c.secondary}">menos</text>`;
  for (let i = 0; i < 5; i++) b += `<rect x="${lx + i * p - 6}" y="${ly}" width="${sq}" height="${sq}" rx="2.5" fill="${L[i]}"/>`;
  b += `<text x="${lx + 5 * p}" y="${ly + 10}" font-size="12" fill="${c.secondary}">mais</text>`;
  b += `<text x="${x0}" y="${ly + 10}" font-size="12" fill="${c.secondary}">a maior sequência acende um dia de cada vez</text>`;
  // números
  const sx = 905;
  b += `<path d="M875 84V${H - 36}" stroke="${c.border}"/>`;
  const dr = (s) => (s.len ? `${fmtDate(s.start, false)} – ${fmtDate(s.end)}` : 'sem sequência agora');
  const rows = [
    [fmtNum(total), 'contribuições no último ano', ''],
    [`${current.len} ${current.len === 1 ? 'dia' : 'dias'}`, 'sequência atual', dr(current)],
    [`${longest.len} ${longest.len === 1 ? 'dia' : 'dias'}`, 'maior sequência', dr(longest)],
  ];
  rows.forEach(([big, label, dates], i) => {
    const y = 104 + i * 64;
    b += `<g class="${anim.cls('rise', 0.4 + i * 0.25)}">`;
    b += `<text x="${sx}" y="${y}" font-size="28" font-weight="700" fill="${i === 2 ? hlFill : c.text}">${big}</text>`;
    b += `<text x="${sx}" y="${y + 24}" font-size="14" fill="${c.secondary}">${label}${dates ? ` · ${dates}` : ''}</text></g>`;
  });
  return svg({
    w: W,
    h: H,
    mode,
    title: `Contribuições: ${total} no último ano, sequência atual de ${current.len} dias, maior sequência de ${longest.len} dias` + (SAMPLE ? ' (dados de exemplo)' : ''),
    body: b,
    anim,
  });
}

// ---------- 7. projetos ----------

function squaresRow(anim, L, x0, y, n, seed, t0 = 0.2) {
  const rand = rng(seed);
  let b = '';
  for (let i = 0; i < n; i++) {
    const lvl = Math.floor(rand() * 5);
    b += `<rect class="${anim.cls('pop', t0 + i * 0.03)}" x="${x0 + i * 16}" y="${y}" width="12" height="12" rx="2.5" fill="${L[lvl]}"/>`;
  }
  return b;
}

async function cardProjectsHead(mode) {
  const c = config.colors[mode];
  const anim = new Anim(12);
  const W = 1280;
  const H = 104;
  let b = `<text x="40" y="62" font-size="26" font-weight="700" fill="${c.text}">Projetos</text>`;
  b += `<text x="182" y="62" font-size="15" fill="${c.secondary}">$ ls ~/repos</text>`;
  b += squaresRow(anim, c.levels, 760, 36, 30, 'head-a');
  b += squaresRow(anim, c.levels, 760, 54, 30, 'head-b', 0.35);
  return svg({ w: W, h: H, mode, title: 'Projetos', body: b, anim });
}

function wrap(text, max) {
  const words = text.split(/\s+/);
  const lines = [''];
  for (const w of words) {
    const cur = lines[lines.length - 1];
    if ((cur + ' ' + w).trim().length > max) lines.push(w);
    else lines[lines.length - 1] = (cur + ' ' + w).trim();
  }
  if (lines.length > 2) {
    lines.length = 2;
    lines[1] = lines[1].slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
  }
  return lines;
}

async function cardProject(mode, pr, i) {
  const c = config.colors[mode];
  const L = c.levels;
  const anim = new Anim(12);
  const W = 630;
  const H = 210;
  let b = squaresRow(anim, L, 30, 26, 36, pr.name + i);
  b += `<g class="${anim.cls('rise', 0.4)}"><text x="30" y="82" font-size="21" font-weight="700" fill="${c.text}">${esc(pr.name)}</text>`;
  wrap(pr.description, 56).forEach((line, k) => {
    b += `<text x="30" y="${114 + k * 24}" font-size="16" fill="${c.secondary}">${esc(line)}</text>`;
  });
  b += `</g><g class="${anim.cls('rise', 0.6)}">`;
  b += `<rect x="30" y="171" width="12" height="12" rx="2.5" fill="${L[3]}"/>`;
  b += `<text x="50" y="182" font-size="15" fill="${c.text}">${esc(pr.language)}</text>`;
  let x = 50 + pr.language.length * 9 + 22;
  for (const tag of (pr.tags ?? []).slice(0, 3)) {
    const tw = tag.length * 7.8 + 20;
    b += `<rect x="${x}" y="164" width="${tw}" height="26" rx="6" fill="${L[0]}" stroke="${c.border}"/>`;
    b += `<text x="${x + 10}" y="182" font-size="13" fill="${c.secondary}">${esc(tag)}</text>`;
    x += tw + 8;
  }
  b += `</g>`;
  return svg({ w: W, h: H, mode, title: `${pr.name}: ${pr.description}`, body: b, anim });
}

// ---------- 8. links ----------

async function cardLink(mode, ln) {
  const c = config.colors[mode];
  const L = c.levels;
  const anim = new Anim(10);
  const W = 300;
  const H = 90;
  let b = `<g class="${anim.cls('pop', 0.2)}">${icon(ln.icon, 28, 29, 32, c.text)}</g>`;
  b += `<text class="${anim.cls('rise', 0.35)}" x="78" y="52" font-size="20" font-weight="700" fill="${c.text}">${esc(ln.label)}</text>`;
  for (let k = 0; k < 9; k++) {
    const x = 236 + (k % 3) * 13;
    const y = 27 + Math.floor(k / 3) * 13;
    b += `<rect class="${anim.cls('pop', 0.3 + k * 0.06)}" x="${x}" y="${y}" width="10" height="10" rx="2" fill="${L[1 + ((k * 7) % 4)]}"/>`;
  }
  return svg({ w: W, h: H, mode, title: ln.label, body: b, anim });
}

// ---------- 9. rodapé ----------

async function cardFooter(mode) {
  const c = config.colors[mode];
  const L = c.levels;
  const anim = new Anim(12);
  const W = 1280;
  const H = 210;
  const n = 60;
  let b = `<text class="${anim.cls('rise', 0.2)}" x="40" y="58" font-size="20"><tspan fill="${L[3]}" font-weight="700">$</tspan><tspan fill="${c.text}"> git push origin main</tspan></text>`;
  for (let i = 0; i < n; i++) {
    const x = 40 + i * 19;
    b += `<rect x="${x}" y="84" width="15" height="15" rx="3" fill="${L[0]}"/>`;
    const fill = L[2 + Math.min(2, Math.floor((i / n) * 3))];
    b += `<rect class="${anim.cls('pop', 0.8 + i * 0.04, 0.25)}" x="${x}" y="84" width="15" height="15" rx="3" fill="${fill}"/>`;
  }
  b += `<text class="${anim.cls('fade', 3.2)}" x="${W - 40}" y="97" font-size="15" text-anchor="end" fill="${c.secondary}">100%</text>`;
  b += `<text class="${anim.cls('rise', 3.3)}" x="40" y="140" font-size="15" fill="${c.secondary}">Writing objects: 100% (${n}/${n}), done.</text>`;
  b += `<text class="${anim.cls('rise', 3.7)}" x="40" y="172" font-size="18" font-weight="700" fill="${c.text}">Everything up-to-date</text>`;
  return svg({ w: W, h: H, mode, title: 'git push origin main: Everything up-to-date', body: b, anim });
}

// ---------- saída ----------

await rm(cardsDir, { recursive: true, force: true });
await mkdir(cardsDir, { recursive: true });

const cards = [
  { file: 'header', make: cardHeader, alt: `${config.fullName}: ${config.role}, ${config.location}` },
  { file: 'about', make: cardAbout, alt: 'Sobre mim, em formato de git log' },
  { file: 'stack', make: cardStack, alt: 'Stack: ' + config.stack.map((s) => s.name).join(', ') },
  { file: 'stats', make: cardStats, alt: 'Estatísticas do GitHub' },
  { file: 'languages', make: cardLanguages, alt: 'Linguagens mais usadas' },
  { file: 'streak', make: cardStreak, alt: 'Gráfico de contribuições e sequências' },
  { file: 'projects', make: cardProjectsHead, alt: 'Projetos' },
  ...config.projects.slice(0, 4).map((pr, i) => ({
    file: `project-${i + 1}`,
    make: (m) => cardProject(m, pr, i),
    alt: `${pr.name}: ${pr.description}`,
    href: pr.url,
  })),
  ...config.links.slice(0, 4).map((ln) => ({
    file: `link-${ln.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    make: (m) => cardLink(m, ln),
    alt: ln.label,
    href: ln.url,
  })),
  { file: 'footer', make: cardFooter, alt: 'git push origin main: Everything up-to-date' },
];

let bytes = 0;
for (const card of cards) {
  for (const mode of MODES) {
    const out = await card.make(mode);
    bytes += out.length;
    await writeFile(path.join(cardsDir, `${card.file}-${mode}.svg`), out);
  }
}

const byFile = Object.fromEntries(cards.map((c) => [c.file, c]));
const pic = (file, width) => {
  const c = byFile[file];
  const p =
    THEME === 'auto'
      ? `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${file}-dark.svg"><img src="profile/cards/${file}-light.svg" width="${width}" alt="${esc(c.alt)}"></picture>`
      : `<img src="profile/cards/${file}-${THEME}.svg" width="${width}" alt="${esc(c.alt)}">`;
  return c.href ? `<a href="${esc(c.href)}">${p}</a>` : p;
};
const projects = cards.filter((c) => c.file.startsWith('project-')).map((c) => c.file);
const links = cards.filter((c) => c.file.startsWith('link-')).map((c) => c.file);
const pairs = [];
for (let i = 0; i < projects.length; i += 2) pairs.push(projects.slice(i, i + 2).map((f) => pic(f, '49%')).join('\n'));

const readme = `<!-- Gerado por profile/render.mjs. Para mudar algo, edite profile/config.json. -->
<div align="center">

${pic('header', '100%')}

${pic('about', '100%')}

${pic('stack', '100%')}

${pic('stats', '49%')}
${pic('languages', '49%')}

${pic('streak', '100%')}

${pic('projects', '100%')}

${pairs.join('\n\n')}

${links.map((f) => pic(f, '23%')).join('\n')}

${pic('footer', '100%')}

</div>
`;
await writeFile(path.join(root, 'README.md'), readme);
console.log(`${cards.length * MODES.length} cards em profile/cards/ (${Math.round(bytes / 1024)} KB) e README.md escritos.`);
