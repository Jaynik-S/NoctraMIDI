const SNAPSHOT_ID = "noctra-snapshot";
const SNAPSHOT_VERSION = 1;
const OPEN_COMMENT = ["<!", "--"].join("");
const CLOSE_COMMENT = ["--", ">"].join("");
const CLOSE_SCRIPT = ["<", "/script>"].join("");

export function bytesToBase64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < view.length; i += chunk) {
    binary += String.fromCharCode(...view.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function serializeSnapshot(snapshot) {
  return JSON.stringify(snapshot)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

export function createSnapshot(name, originalBytes, currentNotes) {
  return {
    v: SNAPSHOT_VERSION,
    name: String(name || ""),
    midi: bytesToBase64(originalBytes),
    notes: currentNotes.map(
      ({ id, pitch, start, duration, velocity, track, channel }) => ({
        id,
        pitch,
        start,
        duration,
        velocity,
        track,
        channel,
      }),
    ),
  };
}

export function parseSnapshot(text) {
  if (!text || typeof text !== "string") return null;
  const data = JSON.parse(text);
  if (
    !data ||
    data.v !== SNAPSHOT_VERSION ||
    typeof data.midi !== "string" ||
    !Array.isArray(data.notes)
  ) {
    return null;
  }
  return {
    v: data.v,
    name: typeof data.name === "string" ? data.name : "",
    bytes: base64ToBytes(data.midi),
    notes: data.notes,
  };
}

export function buildSnapshotPatch(originalMap, currentNotes) {
  const next = new Map(currentNotes.map((n) => [n.id, n]));
  const patch = [];
  for (const a of originalMap.values()) {
    const b = next.get(a.id) ?? null;
    if (
      !b ||
      a.pitch !== b.pitch ||
      a.start !== b.start ||
      a.duration !== b.duration ||
      a.velocity !== b.velocity
    ) {
      patch.push([a, b]);
    }
  }
  for (const b of currentNotes) {
    if (!originalMap.has(b.id)) {
      patch.push([null, b]);
    }
  }
  return patch;
}

export function captureShell(doc) {
  const license = [...doc.childNodes]
    .filter((n) => n.nodeType === 8)
    .map((n) => `${OPEN_COMMENT}${n.data}${CLOSE_COMMENT}\n`)
    .join("");
  const scriptEl = doc.currentScript || doc.querySelector("script:not([type])");
  const headClone = doc.head.cloneNode(true);
  headClone.querySelectorAll("script").forEach((el) => el.remove());
  const bodyClone = doc.body.cloneNode(true);
  bodyClone.querySelectorAll("script").forEach((el) => el.remove());
  bodyClone.className = "empty";
  return {
    license,
    headHtml: headClone.innerHTML,
    bodyHtml: bodyClone.innerHTML,
    getScript: () => scriptEl?.textContent || "",
  };
}

export function readSnapshot(doc) {
  const el = doc.getElementById(SNAPSHOT_ID);
  if (!el) return null;
  try {
    return parseSnapshot(el.textContent);
  } catch (err) {
    console.error("Could not read embedded NoctraMIDI snapshot:", err);
    return null;
  }
}

export function reviewFilename(name) {
  const base = String(name || "").replace(/\.midi?$/i, "") || "NoctraMIDI";
  return `${base}-review.html`;
}

export function buildReviewHtml(shell, snapshot) {
  const title = snapshot.name ? `${snapshot.name} — NoctraMIDI` : "NoctraMIDI";
  const headHtml = shell.headHtml.replace(
    /<title>[\s\S]*?<\/title>/i,
    () => `<title>${escapeHtml(title)}</title>`,
  );
  const dataJson = serializeSnapshot(snapshot);
  const script = shell.getScript();
  return (
    shell.license +
    '<!doctype html>\n<html lang="en">\n  <head>' +
    headHtml +
    '</head>\n  <body class="empty">' +
    shell.bodyHtml +
    `\n    <script id="${SNAPSHOT_ID}" type="application/json">` +
    dataJson +
    CLOSE_SCRIPT +
    "\n    <script>\n" +
    script +
    "\n    " +
    CLOSE_SCRIPT +
    "\n  </body>\n</html>\n"
  );
}
