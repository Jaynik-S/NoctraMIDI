import { pedalReleases } from "./pedal.js";
import { separateHands, HAND_COLORS } from "./hands.js";
import {
  captureShell,
  createSnapshot,
  buildReviewHtml,
  readSnapshot,
  buildSnapshotPatch,
  reviewFilename,
} from "./export-html.js";
import {
  createElement,
  Undo2,
  Redo2,
  Keyboard,
  FolderOpen,
  FileCode2,
  Download,
  Play,
  Pause,
  SkipBack,
  Layers,
  Hand,
  Type,
  Magnet,
  Minus,
  Plus,
  Eye,
  EyeOff,
  ChevronLeft,
  ChevronRight,
  Trash2,
  ShieldCheck,
  Piano,
  Music2,
} from "lucide";
import { parse, encode, sample } from "./midi.js";
import { unlock, tone, silence, prepare, setPreset } from "./audio.js";
import {
  canvas,
  c,
  view as v,
  resize,
  keyAt,
  rect,
  line,
  bar,
  noteLabel,
  background,
  piano,
} from "./view.js";
const shell = captureShell(document);
const $ = (id) => document.getElementById(id);
const sound = $("sound");
const soundKey = "noctramidi.piano";
try {
  const saved = localStorage.getItem(soundKey);
  if ([...sound.options].some((option) => option.value === saved))
    sound.value = saved;
} catch {
  /* Storage can be disabled for local files. */
}
setPreset(sound.value);
sound.onchange = () => {
  setPreset(sound.value);
  try {
    localStorage.setItem(soundKey, sound.value);
  } catch {
    /* Session only. */
  }
};
let ready = false,
  pendingPreview = null;
$("play").disabled = true;
prepare()
  .then(() => {
    ready = true;
    $("loading").hidden = true;
    $("play").disabled = false;
    if (pendingPreview) tone(...pendingPreview);
    pendingPreview = null;
  })
  .catch((error) => {
    $("loading").textContent = "Piano unavailable";
    console.error(error);
  });
function icon(id, data) {
  const el = $(id),
    svg = createElement(data);
  svg.setAttribute("width", 16);
  svg.setAttribute("height", 16);
  el.querySelector("svg")?.remove();
  el.prepend(svg);
}
Object.entries({
  undo: Undo2,
  redo: Redo2,
  help: Keyboard,
  open: FolderOpen,
  browse: FolderOpen,
  "save-html": FileCode2,
  save: Download,
  home: SkipBack,
  play: Play,
  tracks: Layers,
  hands: Hand,
  labels: Type,
  snap: Magnet,
  minus: Minus,
  plus: Plus,
  diff: Eye,
  prev: ChevronLeft,
  next: ChevronRight,
  remove: Trash2,
  local: ShieldCheck,
  range: Piano,
  sample: Music2,
}).forEach(([id, data]) => icon(id, data));
const dialog = document.querySelector("dialog");
function promptUser(title, body = "", action) {
  dialog.querySelector("h2").textContent = title;
  dialog.querySelector("article").textContent = body;
  dialog.querySelector(".secondary").hidden = !action;
  dialog.querySelector(".primary").textContent = action ? "Confirm" : "Close";
  dialog.returnValue = "";
  dialog.querySelector("form").onsubmit = (e) => {
    e.preventDefault();
    dialog.close();
    if (e.submitter?.value === "ok") action?.();
  };
  dialog.showModal();
}
$("help").onclick = () => {
  promptUser("Editing shortcuts");
  const shortcuts = document.createElement("dl");
  for (const [action, keys] of [
    ["Play or pause", "Space"],
    ["Return to start", "Home"],
    ["Move forward in time", "Scroll up"],
    ["Zoom", "Ctrl / ⌘ + scroll"],
    ["Add note", "Double-click empty lane"],
    ["Select group", "Drag empty space"],
    ["Toggle selection", "Shift / Ctrl / ⌘ + click"],
    ["Move or resize", "Drag note or edge"],
    ["Delete selection", "Delete / Backspace"],
    ["Restore original", "Right-click outline"],
    ["Undo or redo", "Ctrl / ⌘ + Z / Y"],
    ["Deselect or cancel drag", "Esc"],
  ]) {
    const dt = document.createElement("dt"),
      dd = document.createElement("dd");
    dt.textContent = action;
    dd.textContent = keys;
    shortcuts.append(dt, dd);
  }
  dialog.querySelector("article").append(shortcuts);
};
function paintRange(input) {
  const fraction =
    (input.valueAsNumber - Number(input.min)) /
    (Number(input.max) - Number(input.min));
  input.style.setProperty("--progress", (fraction * 100).toFixed(3) + "%");
}
let scrollTarget;
let song,
  originalBytes,
  original,
  notes,
  serial,
  pedal,
  soundingEnd,
  ordered = [],
  changes = [],
  selected = new Set(),
  past = [],
  future = [],
  drag,
  focus,
  preview,
  previewTimer;
let overlay = true,
  snap = false,
  handMode = false,
  showLabels = false,
  handMap = new Map(),
  zoom = 1,
  duration = 0,
  playing = false,
  epoch,
  rate = 1,
  cursor = 0,
  animation;
const lanes = new Map(),
  hidden = new Set(),
  lane = (n) => n.track * 16 + n.channel;
const colors = [
  "#68cefa",
  "#ffbd72",
  "#f498c4",
  "#80aaff",
  "#f4df80",
  "#8ce0db",
];
const color = (n) => {
  if (handMode) {
    const side = handMap.get(n.id);
    if (side) return HAND_COLORS[side];
  }
  return lanes.get(lane(n)).color;
};
const end = (n) => n.start + n.duration;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
function load(data, name, rawBytes = null) {
  pause();
  song = data;
  originalBytes = rawBytes;
  pedal = pedalReleases(song);
  serial = data.notes.length;
  original = new Map(data.notes.map((n) => [n.id, Object.freeze(n)]));
  notes = new Map(original);
  selected.clear();
  past = [];
  future = [];
  v.tick = 0;
  focus = drag = null;
  $("filename").textContent = name;
  $("filename").title = name;
  document.title = name ? `${name} — NoctraMIDI` : "NoctraMIDI";
  document.body.classList.remove("empty");
  resize();
  hidden.clear();
  lanes.clear();
  $("layers").replaceChildren();
  for (const n of data.notes.length ? data.notes : [{ track: 0, channel: 0 }]) {
    const k = lane(n);
    if (lanes.has(k)) continue;
    const label = document.createElement("label"),
      box = document.createElement("input"),
      dot = document.createElement("em");
    const laneColor = colors[lanes.size % colors.length];
    box.type = "checkbox";
    box.checked = true;
    dot.style.background = laneColor;
    lanes.set(k, {
      track: n.track,
      channel: n.channel,
      color: laneColor,
      box,
    });
    box.onchange = () => {
      pause();
      if (box.checked) hidden.delete(k);
      else hidden.add(k);
      for (const id of selected)
        if (hidden.has(lane(notes.get(id)))) selected.delete(id);
      inspect();
      draw();
    };
    const trackName = document.createElement("span");
    trackName.textContent = song.tracks[n.track] || "Piano";
    trackName.title = trackName.textContent;
    const channel = document.createElement("small");
    channel.textContent = "Ch " + (n.channel + 1);
    label.append(box, dot, trackName, channel);
    $("layers").append(label);
  }
  $("info").textContent =
    Math.round(song.bpm) +
    " BPM · " +
    song.meters[0].numerator +
    "/" +
    song.meters[0].denominator +
    " · " +
    song.ppq +
    " PPQ";
  setZoom(1);
  refresh();
}
function positionTracks() {
  const panel = $("layers");
  if (!panel.matches(":popover-open")) return;
  const trigger = $("tracks").getBoundingClientRect();
  const left = clamp(
    trigger.left + trigger.width / 2 - panel.offsetWidth / 2,
    8,
    innerWidth - panel.offsetWidth - 8,
  );
  panel.style.left = Math.round(left) + "px";
  panel.style.top = trigger.bottom + 6 + "px";
}
$("layers").addEventListener("toggle", positionTracks);
window.addEventListener("resize", positionTracks);
$("sample").onclick = () => load(sample(), "Nocturne in E minor.mid");
$("open").onclick = $("browse").onclick = () => $("file").click();
async function read(file) {
  if (!file) return;
  try {
    const rawBytes = new Uint8Array(await file.arrayBuffer());
    const data = parse(rawBytes);
    const replace = () => load(data, file.name, rawBytes);
    if (changes.length)
      promptUser(
        "Replace current MIDI?",
        "Unsaved edits will be lost.",
        replace,
      );
    else replace();
  } catch (err) {
    promptUser("Could not open MIDI", String(err));
  }
}
$("file").onchange = (e) => {
  read(e.target.files[0]);
  e.target.value = "";
};
window.ondragover = (e) => {
  e.preventDefault();
  document.body.classList.add("drag");
};
window.ondragleave = (e) => {
  if (!e.relatedTarget) document.body.classList.remove("drag");
};
window.ondrop = (e) => {
  e.preventDefault();
  document.body.classList.remove("drag");
  read(e.dataTransfer.files[0]);
};
$("save-html").onclick = () => {
  if (!song) return;
  const baseBytes = originalBytes ?? encode(song, [...original.values()]);
  const snapshot = createSnapshot($("filename").textContent, baseBytes, [
    ...notes.values(),
  ]);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([buildReviewHtml(shell, snapshot)], {
      type: "text/html;charset=utf-8",
    }),
  );
  a.download = reviewFilename($("filename").textContent);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
};
$("save").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([encode(song, [...notes.values()])], { type: "audio/midi" }),
  );
  a.download =
    $("filename").textContent.replace(/\.midi?$/i, "") + "-edited.mid";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
};
function inspect() {
  $("inspector").hidden = !selected.size;
  if (!selected.size) return;
  const group = [...selected].map((id) => notes.get(id)),
    vel = group[0].velocity;
  $("count").textContent = group.length + " selected";
  $("velocity").value = vel;
  paintRange($("velocity"));
  document.querySelector("output").value = group.some((n) => n.velocity !== vel)
    ? "Mix"
    : vel;
}
function diff(a, b) {
  if (!a) return "added";
  if (!b) return "deleted";
  if (a.pitch !== b.pitch || a.start !== b.start || a.duration !== b.duration)
    return "moved";
  if (a.velocity !== b.velocity) return "velocity";
}
const handsBtn = $("hands");
const handsKey = "noctramidi.hands";
const labelsBtn = $("labels");
const labelsKey = "noctramidi.noteLabels";
try {
  handMode = localStorage.getItem(handsKey) === "true";
  showLabels = localStorage.getItem(labelsKey) === "true";
} catch {
  /* Storage may be disabled for local files. */
}
handsBtn.ariaPressed = String(handMode);
$("hand-legend").hidden = !handMode;
labelsBtn.ariaPressed = String(showLabels);

function updateHands() {
  handMap = handMode && song ? separateHands(song, ordered) : new Map();
}

handsBtn.onclick = () => {
  handMode = !handMode;
  handsBtn.ariaPressed = String(handMode);
  $("hand-legend").hidden = !handMode;
  try {
    localStorage.setItem(handsKey, String(handMode));
  } catch {
    /* Session only. */
  }
  updateHands();
  draw();
};

labelsBtn.onclick = () => {
  showLabels = !showLabels;
  labelsBtn.ariaPressed = String(showLabels);
  try {
    localStorage.setItem(labelsKey, String(showLabels));
  } catch {
    /* Session only. */
  }
  draw();
};

const sustain = $("sustain");
const sustainKey = "noctramidi.autoSustain";
try {
  sustain.ariaPressed = String(localStorage.getItem(sustainKey) === "true");
} catch {
  /* Storage may be disabled for local files. */
}
sustain.onclick = () => {
  const resume = playing;
  if (resume) pause();
  sustain.ariaPressed = String(sustain.ariaPressed !== "true");
  try {
    localStorage.setItem(sustainKey, sustain.ariaPressed);
  } catch {
    /* Session only. */
  }
  updatePlayback();
  draw();
  // Disabling the pedal in the last ringing tail must not restart the song.
  if (resume && song.seconds(v.tick) < duration) play();
};

function updatePlayback() {
  soundingEnd =
    sustain.ariaPressed === "true"
      ? pedal.withAuto(ordered)
      : pedal.recordedEnd;
  sustain.title = ordered.some(pedal.eligible)
    ? "Infer missing pedal for playback only. Recorded sustain is preserved."
    : "No piano channels need automatic sustain. Recorded pedal is preserved.";
  let last = song.ppq;
  for (const n of original.values()) last = Math.max(last, end(n));
  for (const n of ordered) last = Math.max(last, soundingEnd(n));
  duration = song.seconds(last);
  v.tick = Math.min(last, v.tick);
  $("seek").max = duration;
  $("total").textContent = format(duration);
}

function refresh() {
  ordered = [...notes.values()].sort((a, b) => a.start - b.start);
  updateHands();
  updatePlayback();
  changes = [];
  const totals = { deleted: 0, moved: 0, added: 0, velocity: 0 };
  for (const a of original.values()) {
    const b = notes.get(a.id),
      type = diff(a, b);
    if (type) {
      changes.push({ a, b, type });
      totals[type]++;
    }
  }
  for (const b of ordered) {
    if (!original.has(b.id)) {
      changes.push({ b, type: "added" });
      totals.added++;
    }
  }
  changes.sort((x, y) => (x.b || x.a).start - (y.b || y.a).start);
  $("summary").textContent = Object.entries(totals)
    .filter(([k, n]) => k !== "velocity" || n)
    .map(([k, n]) => n + " " + k)
    .join(" · ");
  $("summary").title = $("summary").textContent;
  $("undo").disabled = !past.length;
  $("redo").disabled = !future.length;
  $("prev").disabled = $("next").disabled = !changes.length;
  inspect();
  draw();
}
function apply(patch, side) {
  pause();
  selected.clear();
  focus = null;
  for (const pair of patch) {
    const n = pair[side],
      id = (pair[0] || pair[1]).id;
    if (n) {
      notes.set(id, n);
      if (!hidden.has(lane(n))) selected.add(id);
    } else notes.delete(id);
  }
  refresh();
}
function commit(pairs) {
  const patch = pairs.filter(([a, b]) => diff(a, b));
  if (!patch.length) return refresh();
  past.push(patch);
  future = [];
  apply(patch, 1);
}
function history(from, to, side) {
  if (!from.length || drag) return;
  const patch = from.pop();
  to.push(patch);
  apply(patch, side);
}
$("undo").onclick = () => history(past, future, 0);
$("redo").onclick = () => history(future, past, 1);
const group = () => [...selected].map((id) => notes.get(id));
$("remove").onclick = () => commit(group().map((n) => [n, null]));
$("velocity").oninput = (e) => {
  paintRange(e.target);
  document.querySelector("output").value = e.target.value;
};
$("velocity").onchange = (e) =>
  commit(group().map((n) => [n, { ...n, velocity: +e.target.value }]));
$("snap").onclick = () => {
  $("snap").ariaPressed = String((snap = !snap));
};
$("division").onchange = () => {
  if (!snap) $("snap").click();
};
$("diff").onclick = () => {
  $("diff").ariaPressed = String((overlay = !overlay));
  icon("diff", overlay ? Eye : EyeOff);
  focus = null;
  draw();
};
function jump(step) {
  pause();
  let index = changes.findIndex(({ a, b }) => (b || a).id === focus);
  if (index < 0) index = step > 0 ? -1 : 0;
  const { a, b } = changes[(index + step + changes.length) % changes.length],
    n = b || a;
  if (!overlay) $("diff").click();
  hidden.delete(lane(n));
  lanes.get(lane(n)).box.checked = true;
  selected.clear();
  inspect();
  focus = n.id;
  const from = v.tick,
    to = Math.max(0, n.start - (v.strike * 0.33) / v.scale),
    start = performance.now();
  function frame(now) {
    const f = clamp((now - start) / 260, 0, 1);
    v.tick = from + (to - from) * (1 - (1 - f) ** 3);
    draw();
    if (f < 1) animation = requestAnimationFrame(frame);
  }
  animation = requestAnimationFrame(frame);
}
$("prev").onclick = () => jump(-1);
$("next").onclick = () => jump(1);
function format(s) {
  return (
    Math.floor(s / 60) +
    ":" +
    String(Math.floor(s % 60)).padStart(2, "0") +
    "." +
    (Math.floor(s * 10) % 10)
  );
}
function audition(pitch, velocity) {
  if (ready) tone(pitch, velocity);
  else {
    unlock();
    pendingPreview = [pitch, velocity];
  }
  preview = pitch;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    preview = null;
    draw();
  }, 210);
  draw();
}
function pause() {
  cancelAnimationFrame(animation);
  scrollTarget = null;
  playing = false;
  pendingPreview = null;
  silence();
  icon("play", Play);
}
function play() {
  pause();
  if (song.seconds(v.tick) >= duration) v.tick = 0;
  playing = true;
  icon("play", Pause);
  epoch = unlock() - song.seconds(v.tick) / rate;
  cursor = 0;
  function frame() {
    const now = unlock(),
      s = (now - epoch) * rate;
    v.tick = song.tick(Math.min(duration, s));
    while (cursor < ordered.length) {
      const n = ordered[cursor],
        at = epoch + song.seconds(n.start) / rate;
      if (at > now + 0.12) break;
      cursor++;
      const stop = epoch + song.seconds(soundingEnd(n)) / rate;
      if (!hidden.has(lane(n)) && stop > now)
        tone(
          n.pitch,
          n.velocity,
          stop - Math.max(now, at),
          Math.max(now, at),
          Math.max(0, now - at),
        );
    }
    draw();
    if (s >= duration) pause();
    else animation = requestAnimationFrame(frame);
  }
  frame();
}
$("play").onclick = () => {
  if (playing) {
    pause();
    draw();
  } else play();
};
$("speed").onchange = (e) => {
  rate = parseFloat(e.target.value);
  if (playing) play();
};
function seek(t) {
  cancelAnimationFrame(animation);
  scrollTarget = null;
  v.tick = clamp(t, 0, song.tick(duration));
  if (playing) play();
  else draw();
}
$("seek").oninput = (e) => seek(song.tick(+e.target.value));
$("home").onclick = () => seek(0);
function setZoom(z) {
  zoom = clamp(z, 0.25, 6);
  v.scale = (zoom * 84) / song.ppq;
  $("zoom").textContent = Math.round(zoom * 100) + "%";
}
$("minus").onclick = () => {
  setZoom(zoom / 1.25);
  draw();
};
$("plus").onclick = () => {
  setZoom(zoom * 1.25);
  draw();
};
canvas.onwheel = (e) => {
  e.preventDefault();
  if (!song || drag) return;
  const delta = e.deltaY * (e.deltaMode ? 16 : 1);
  if (e.ctrlKey || e.metaKey) {
    setZoom(zoom * Math.exp(-delta * 0.002));
    draw();
  } else {
    const target = clamp(
      (scrollTarget ?? v.tick) - delta / v.scale,
      0,
      song.tick(duration),
    );
    pause();
    scrollTarget = target;
    function scrollFrame() {
      const distance = target - v.tick;
      if (Math.abs(distance) * v.scale < 0.4) {
        scrollTarget = null;
        v.tick = target;
      } else {
        v.tick += distance * 0.37;
        animation = requestAnimationFrame(scrollFrame);
      }
      draw();
    }
    scrollFrame();
  }
};
const visible = (r) => r && r.y + r.h >= 0 && r.y <= v.strike;
function halo(r) {
  bar({ x: r.x - 3, y: r.y - 3, w: r.w + 6, h: r.h + 6 }, null, "white", 2);
}
function draw() {
  background(song);
  const active = new Map();
  if (song) {
    const s = song.seconds(v.tick);
    const meter = song.meters.findLast((m) => m.start <= v.tick);
    const bpm = 60 / ((song.seconds(v.tick + 1) - s) * song.ppq);
    const info =
      Math.round(bpm) +
      " BPM · " +
      meter.numerator +
      "/" +
      meter.denominator +
      " · " +
      song.ppq +
      " PPQ";
    if ($("info").textContent !== info) $("info").textContent = info;
    $("now").textContent = format(s);
    $("seek").value = s;
    paintRange($("seek"));
    const limit = v.tick + v.strike / v.scale;
    for (const item of ordered) {
      const n = drag ? notes.get(item.id) : item;
      if (!drag && n.start > limit) break;
      if (end(n) < v.tick || n.start > limit || hidden.has(lane(n))) continue;
      const r = rect(n);
      if (!r) continue;
      const diffType = overlay && diff(original.get(n.id), n);
      const fill = diffType === "added" ? "#65eda2" : color(n);
      if (playing && n.start <= v.tick && end(n) > v.tick)
        active.set(n.pitch, fill);
      const alpha = 0.5 + n.velocity / 254;
      c.globalAlpha = alpha;
      bar(r, fill);
      c.globalAlpha = 1;
      bar(
        r,
        null,
        selected.has(n.id)
          ? "white"
          : diffType === "velocity"
            ? "#fff09a"
            : "#ffffff40",
        selected.has(n.id) ? 2 : 1,
      );
      if (showLabels) noteLabel(r, n.pitch, fill, alpha);
      if (focus === n.id) halo(r);
    }
    let ghosts = changes;
    if (overlay && drag?.started && drag.n) {
      ghosts = changes.filter(({ a }) => a && !selected.has(a.id));
      for (const id of selected) {
        const a = original.get(id),
          b = notes.get(id);
        if (diff(a, b) === "moved") ghosts.push({ a, b, type: "moved" });
      }
    }
    if (overlay)
      for (const { a, b, type } of ghosts) {
        if (!a || hidden.has(lane(a)) || type === "velocity") continue;
        const r = rect(a),
          to = b && rect(b);
        if (!r) continue;
        if (to && (visible(r) || visible(to) || r.y < 0 !== to.y < 0)) {
          c.setLineDash([4, 5]);
          line(
            r.x + r.w / 2,
            r.y + r.h / 2,
            to.x + to.w / 2,
            to.y + to.h / 2,
            "#a2bacbab",
          );
        }
        if (visible(r)) {
          c.setLineDash(b ? [5, 3] : [2, 3]);
          bar(r, null, b ? "#d2e8f5b0" : "#ff747a", b ? 1.3 : 2);
        }
        c.setLineDash([]);
        if (!b && focus === a.id) halo(r);
      }
    if (drag?.kind === "box") bar(drag.box, "#65dafa20", "#75daf5");
  }
  if (preview) active.set(preview, "#75daf5");
  piano(active);
}
new ResizeObserver(() => {
  resize();
  draw();
}).observe(canvas);
function contains(r, x, y) {
  return (
    r &&
    x >= r.x - 1 &&
    x <= r.x + r.w + 1 &&
    y >= r.y - 1 &&
    y <= r.y + r.h + 1
  );
}
function hit(x, y) {
  for (let i = ordered.length - 1; i >= 0; i--) {
    const n = ordered[i];
    if (end(n) < v.tick || n.start > v.tick + v.strike / v.scale) continue;
    if (!hidden.has(lane(n)) && contains(rect(n), x, y)) return n;
  }
}
const tickAt = (y) => v.tick + (v.strike - y) / v.scale;
const grid = () => (song.ppq * 4) / Number($("division").value.slice(2));
const quant = (t) => Math.round(snap ? Math.round(t / grid()) * grid() : t);
canvas.ondblclick = ({ offsetX: x, offsetY: y }) => {
  if (!song || y >= v.strike || hit(x, y)) return;
  const target = [...lanes.values()].find((l) => l.box.checked);
  if (!target) return;
  const n = {
    id: ++serial,
    pitch: keyAt(x, y),
    start: Math.max(0, quant(tickAt(y))),
    duration: Math.max(1, Math.round(snap ? grid() : song.ppq / 2)),
    velocity: 85,
    track: target.track,
    channel: target.channel,
  };
  commit([[null, n]]);
  audition(n.pitch);
};
canvas.oncontextmenu = (e) => {
  e.preventDefault();
  if (!song || !overlay || e.offsetY >= v.strike) return;
  for (const { a, b } of changes) {
    if (a && !hidden.has(lane(a)) && contains(rect(a), e.offsetX, e.offsetY)) {
      promptUser(
        b ? "Revert note to original?" : "Restore deleted note?",
        "",
        () => commit([[b, a]]),
      );
      break;
    }
  }
};
function mode(n, y) {
  const r = rect(n),
    edge = Math.min(6, r.h * 0.26);
  return y - r.y < edge ? "top" : r.y + r.h - y < edge ? "bottom" : "move";
}
canvas.onpointerdown = (e) => {
  if (e.button || drag) return;
  const { offsetX: x, offsetY: y } = e;
  if (y >= v.strike) return audition(keyAt(x, y));
  if (!song) return;
  document.activeElement.blur();
  pause();
  focus = null;
  const n = hit(x, y),
    multi = e.shiftKey || e.ctrlKey || e.metaKey;
  if (n) audition(n.pitch, n.velocity);
  if (n && multi && selected.has(n.id)) {
    selected.delete(n.id);
    inspect();
    draw();
    return;
  }
  if (!multi && (!n || !selected.has(n.id))) selected.clear();
  if (n) selected.add(n.id);
  canvas.setPointerCapture(e.pointerId);
  drag = {
    x,
    y,
    n,
    kind: n ? mode(n, y) : "box",
    base: group(),
    box: { x, y, w: 0, h: 0 },
    key: keyAt(x, y),
  };
  inspect();
  draw();
};
canvas.onpointermove = (e) => {
  const { offsetX: x, offsetY: y } = e;
  if (!drag) {
    const n = song && y < v.strike && hit(x, y);
    canvas.style.cursor =
      y >= v.strike
        ? "pointer"
        : n
          ? mode(n, y) === "move"
            ? "move"
            : "ns-resize"
          : "crosshair";
    return;
  }
  const d = drag;
  if (!d.started && Math.hypot(x - d.x, y - d.y) < 3) return;
  d.started = true;
  if (d.kind === "box") {
    const box = (d.box = {
      x: Math.min(x, d.x),
      y: Math.min(y, d.y),
      w: Math.abs(x - d.x),
      h: Math.abs(y - d.y),
    });
    selected = new Set(d.base.map((n) => n.id));
    for (const n of ordered) {
      const r = rect(n);
      if (
        r &&
        !hidden.has(lane(n)) &&
        r.x <= box.x + box.w &&
        r.x + r.w >= box.x &&
        r.y <= box.y + box.h &&
        r.y + r.h >= box.y &&
        visible(r)
      )
        selected.add(n.id);
    }
    inspect();
    draw();
    return;
  }
  const a = original.get(d.n.id),
    top = d.kind === "top",
    move = d.kind === "move";
  const anchor = top ? end(d.n) : d.n.start;
  let dt = quant(anchor + (d.y - y) / v.scale) - anchor;
  if (!snap && a) {
    const back = (top ? end(a) : a.start) - anchor;
    if (Math.abs(back - dt) * v.scale <= 3 && (dt !== 0 || back === 0))
      dt = back;
  }
  let dp = move ? keyAt(x, Math.min(y, v.strike - 1)) - d.key : 0;
  for (const n of d.base) {
    dp = clamp(dp, 21 - n.pitch, 108 - n.pitch);
    dt = clamp(
      dt,
      top ? 1 - n.duration : -n.start,
      d.kind === "bottom" ? n.duration - 1 : Infinity,
    );
  }
  for (const n of d.base)
    notes.set(n.id, {
      ...n,
      pitch: n.pitch + dp,
      start: n.start + (top ? 0 : dt),
      duration: n.duration + (move ? 0 : top ? dt : -dt),
    });
  if (dp !== (d.dp || 0)) {
    d.dp = dp;
    audition(d.n.pitch + dp, d.n.velocity);
  }
  draw();
};
canvas.onpointerup = () => {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (d.kind !== "box" && d.started)
    commit(d.base.map((n) => [n, notes.get(n.id)]));
  else draw();
};
function cancel() {
  if (drag) for (const n of drag.base) notes.set(n.id, n);
  drag = null;
  selected.clear();
  focus = null;
  inspect();
  draw();
}
canvas.onpointercancel = cancel;
window.onkeydown = (e) => {
  if (dialog.open || !song) return;
  const key = e.key.toLowerCase(),
    mod = e.ctrlKey || e.metaKey;
  if (key === "escape") return cancel();
  if (drag) return;
  if (e.code === "Space") {
    e.preventDefault();
    if (!e.repeat) $("play").click();
  } else if (mod && (key === "z" || key === "y")) {
    e.preventDefault();
    $(key === "y" || e.shiftKey ? "redo" : "undo").click();
  } else if (key === "delete" || key === "backspace") {
    e.preventDefault();
    if (selected.size) $("remove").click();
  } else if (key === "home") seek(0);
};
const embedded = readSnapshot(document);
if (embedded) {
  try {
    load(parse(embedded.bytes), embedded.name, embedded.bytes);
    const patch = buildSnapshotPatch(original, embedded.notes);
    for (const n of embedded.notes) serial = Math.max(serial, n.id);
    if (patch.length) {
      commit(patch);
      selected.clear();
      inspect();
      draw();
    }
  } catch (err) {
    promptUser("Could not open embedded review", String(err));
  }
}
