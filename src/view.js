export const canvas = document.querySelector("canvas"),
  c = canvas.getContext("2d");
export const keys = [];
let white = 0;
for (let pitch = 21; pitch <= 108; pitch++) {
  const black = [1, 3, 6, 8, 10].includes(pitch % 12);
  keys.push({ pitch, black, center: white + (black ? 0 : 0.5) });
  if (!black) white++;
}
export const view = { w: 0, h: 0, strike: 0, unit: 0, scale: 1, tick: 0 };
export function resize() {
  const { clientWidth: w, clientHeight: h } = canvas,
    d = devicePixelRatio;
  canvas.width = w * d;
  canvas.height = h * d;
  c.setTransform(d, 0, 0, d, 0, 0);
  Object.assign(view, {
    w,
    h,
    strike: h - Math.min(96, h * 0.19, w * 0.073),
    unit: w / 52,
  });
}
export function keyAt(x, y) {
  const { unit, strike, h } = view;
  let nearest,
    dist = Infinity;
  for (const k of keys) {
    const delta = Math.abs(x / unit - k.center);
    if (y >= strike) {
      if (k.black && delta < 0.31 && y < strike + (h - strike) * 0.61)
        return k.pitch;
      if (k.black) continue;
    }
    if (delta < dist) {
      dist = delta;
      nearest = k.pitch;
    }
  }
  return nearest;
}
export const yAt = (t) => view.strike - (t - view.tick) * view.scale;
export function rect(n) {
  const key = keys[n.pitch - 21];
  if (!key) return null;
  const w = Math.max(3, view.unit * (key.black ? 0.5 : 0.59) - 1),
    h = Math.max(4, n.duration * view.scale - 1);
  return { x: key.center * view.unit - w / 2, y: yAt(n.start) - h, w, h };
}
export function line(x, y, a, b, color) {
  c.strokeStyle = color;
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(a, b);
  c.stroke();
}
export const PITCH_NAMES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
];
export const noteName = (pitch) => PITCH_NAMES[((pitch % 12) + 12) % 12];
const LABEL_BG = [12, 19, 27];
const rgbCache = new Map();
function parseRgb(color) {
  let rgb = rgbCache.get(color);
  if (rgb) return rgb;
  if (color[0] === "#") {
    const n = parseInt(color.slice(1, 7), 16);
    rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  } else {
    const parts = color.match(/\d+/g);
    rgb = parts ? parts.slice(0, 3).map(Number) : [117, 218, 245];
  }
  rgbCache.set(color, rgb);
  return rgb;
}
function labelInk(fill, alpha) {
  const [r, g, b] = parseRgb(fill);
  const rr = r * alpha + LABEL_BG[0] * (1 - alpha);
  const gg = g * alpha + LABEL_BG[1] * (1 - alpha);
  const bb = b * alpha + LABEL_BG[2] * (1 - alpha);
  return 0.299 * rr + 0.587 * gg + 0.114 * bb > 110 ? "#06141e" : "#f2f7fb";
}
export function noteLabel(r, pitch, fill, alpha) {
  const top = Math.max(0, r.y);
  const bottom = Math.min(view.strike, r.y + r.h);
  const visH = bottom - top;
  if (visH < 9 || r.w < 7) return;
  const text = noteName(pitch);
  const maxByW = text.length > 1 ? r.w * 0.72 : r.w * 0.82;
  const size = Math.min(11, Math.floor(Math.min(visH - 2, maxByW)));
  if (size < 6) return;
  const x = r.x + r.w / 2;
  const y =
    visH <= 24
      ? top + visH / 2
      : Math.max(top + size * 0.65, bottom - Math.max(7, size * 0.75));
  c.font = `700 ${size}px Segoe UI, system-ui, sans-serif`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillStyle = labelInk(fill, alpha);
  c.fillText(text, x, y, r.w - 1);
  c.textAlign = "start";
  c.textBaseline = "alphabetic";
}
export function bar(r, fill, stroke, width = 1) {
  c.beginPath();
  c.roundRect(r.x, r.y, r.w, r.h, Math.min(3, r.w / 3));
  if (fill) {
    c.fillStyle = fill;
    c.fill();
  }
  if (stroke) {
    c.lineWidth = width;
    c.strokeStyle = stroke;
    c.stroke();
    c.lineWidth = 1;
  }
}
export function background(song) {
  const { w, h, unit, strike, tick, scale } = view;
  c.clearRect(0, 0, w, h);
  for (const k of keys) {
    const x = k.center * unit;
    if (k.black) {
      c.fillStyle = "#080e154f";
      c.fillRect(x - unit * 0.25, 0, unit * 0.5, strike);
    } else
      line(
        x - unit / 2,
        0,
        x - unit / 2,
        strike,
        k.pitch % 12 === 0 ? "#263340" : "#17212b",
      );
  }
  if (!song) {
    for (let y = strike; y > 0; y -= 68) line(0, y, w, y, "#192530");
    for (const [pitch, offset, height] of [
      [28, 0, 92],
      [35, 105, 55],
      [40, 176, 114],
      [33, 305, 92],
      [25, 405, 80],
      [37, 512, 107],
      [31, 635, 120],
      [85, 0, 74],
      [92, 84, 124],
      [96, 222, 66],
      [89, 302, 110],
      [101, 425, 126],
      [94, 566, 70],
      [86, 653, 107],
    ]) {
      const r = rect({
        pitch,
        start: offset / scale,
        duration: height / scale,
      });
      bar(r, pitch < 60 ? "#224c64" : "#254655", "#39667a");
    }
    return;
  }
  const end = tick + strike / scale;
  let measure = 1;
  song.meters.forEach(({ start, numerator, denominator }, i) => {
    const beat = (song.ppq * 4) / denominator,
      stop = song.meters[i + 1]?.start ?? Infinity;
    if (!(beat > 0 && numerator > 0)) return;
    const stride = Math.max(1, Math.ceil(8 / (scale * beat)));
    for (
      let j = Math.max(0, Math.ceil((tick - start) / beat / stride) * stride);
      start + j * beat < Math.min(stop, end);
      j += stride
    ) {
      const y = yAt(start + j * beat),
        major = j % numerator === 0;
      line(0, y, w, y, major ? "#344553" : "#1d2a36");
      if (major) {
        c.fillStyle = "#90a6b8";
        c.font = "11px monospace";
        c.fillText(measure + j / numerator, 6, y - 5);
      }
    }
    measure += Math.ceil((stop - start) / beat / numerator);
  });
}
export function piano(active) {
  const { w, h, unit, strike } = view;
  c.fillStyle = "#0a1016";
  c.fillRect(0, strike, w, h - strike);
  for (const black of [false, true])
    for (const k of keys) {
      if (black !== k.black) continue;
      const x = k.center * unit,
        bw = black ? unit * 0.62 : unit - 1,
        bh = (h - strike) * (black ? 0.61 : 1);
      const r = { x: x - bw / 2, y: strike, w: bw, h: bh - 2 };
      bar(
        r,
        active.get(k.pitch) || (black ? "#17212d" : "#dce5eb"),
        black ? "#070d14" : null,
      );
      if (black && unit >= 12)
        line(
          r.x + 1,
          strike + bh - 7,
          r.x + bw - 1,
          strike + bh - 7,
          "#415061",
        );
      if (k.pitch % 12 === 0 && unit >= 14 && bh >= 42) {
        c.fillStyle = "#455361";
        c.font = "600 10px Segoe UI, sans-serif";
        c.textAlign = "center";
        c.fillText(
          "C" + (k.pitch / 12 - 1),
          Math.round(x),
          h - Math.round(bh * 0.14),
        );
        c.textAlign = "start";
      }
    }
  c.fillStyle = "#70d4ef";
  c.fillRect(0, strike - 2, w, 2);
}
