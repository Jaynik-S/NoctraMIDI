import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bytesToBase64,
  base64ToBytes,
  createSnapshot,
  serializeSnapshot,
  parseSnapshot,
  buildSnapshotPatch,
  buildReviewHtml,
  reviewFilename,
} from "../src/export-html.js";
import { parse, encode, sample } from "../src/midi.js";

test("base64 helpers round-trip small and large binary payloads", () => {
  const large = new Uint8Array(75_000);
  for (let i = 0; i < large.length; i++) large[i] = (i * 31) & 0xff;
  assert.deepEqual(base64ToBytes(bytesToBase64(large)), large);
  assert.deepEqual(
    base64ToBytes(bytesToBase64(new Uint8Array(0))),
    new Uint8Array(0),
  );
});

test("snapshot serialization escapes script-breaking characters and round-trips", () => {
  const song = sample();
  const originalBytes = encode(song, song.notes);
  const edited = [
    ...song.notes
      .slice(1)
      .map((n, i) =>
        i === 0 ? { ...n, pitch: n.pitch + 2, start: n.start + 60 } : n,
      ),
    {
      id: 999,
      pitch: 72,
      start: 480,
      duration: 240,
      velocity: 90,
      track: 1,
      channel: 0,
    },
  ];
  const trickyName = "</script><!-- A$&B <test>.mid";
  const snapshot = createSnapshot(trickyName, originalBytes, edited);
  const json = serializeSnapshot(snapshot);
  assert.equal(json.includes("</script"), false);
  assert.equal(json.includes("<!--"), false);

  const parsed = parseSnapshot(json);
  assert.equal(parsed.v, 1);
  assert.equal(parsed.name, trickyName);
  assert.deepEqual(parsed.bytes, originalBytes);
  assert.deepEqual(parsed.notes, edited);
});

test("buildSnapshotPatch classifies deleted, moved, velocity, added, and unchanged notes", () => {
  const originalNotes = [
    {
      id: 1,
      pitch: 60,
      start: 0,
      duration: 480,
      velocity: 80,
      track: 0,
      channel: 0,
    },
    {
      id: 2,
      pitch: 64,
      start: 480,
      duration: 480,
      velocity: 80,
      track: 0,
      channel: 0,
    },
    {
      id: 3,
      pitch: 67,
      start: 960,
      duration: 480,
      velocity: 80,
      track: 0,
      channel: 0,
    },
    {
      id: 4,
      pitch: 72,
      start: 1440,
      duration: 480,
      velocity: 80,
      track: 0,
      channel: 0,
    },
  ];
  const originalMap = new Map(originalNotes.map((n) => [n.id, n]));
  assert.deepEqual(buildSnapshotPatch(originalMap, originalNotes), []);

  const currentNotes = [
    originalNotes[0], // unchanged
    { ...originalNotes[1], pitch: 65 }, // moved
    { ...originalNotes[2], velocity: 110 }, // velocity
    // id 4 deleted
    {
      id: 5,
      pitch: 76,
      start: 1920,
      duration: 240,
      velocity: 85,
      track: 0,
      channel: 0,
    }, // added
  ];
  const patch = buildSnapshotPatch(originalMap, currentNotes);
  assert.equal(patch.length, 4);
  assert.deepEqual(patch[0], [originalNotes[1], currentNotes[1]]);
  assert.deepEqual(patch[1], [originalNotes[2], currentNotes[2]]);
  assert.deepEqual(patch[2], [originalNotes[3], null]);
  assert.deepEqual(patch[3], [null, currentNotes[3]]);
});

test("buildReviewHtml embeds snapshot, title, license, and app script safely", () => {
  const song = sample();
  const originalBytes = encode(song, song.notes);
  const snapshot = createSnapshot("A$&B <1>.mid", originalBytes, song.notes);
  const shell = {
    license: "<!-- MIT -->\n",
    headHtml:
      '<meta charset="utf-8"><title>NoctraMIDI</title><style>body{}</style>',
    bodyHtml: "<header></header>",
    getScript: () => "console.log('ok');",
  };
  const html = buildReviewHtml(shell, snapshot);
  assert.ok(html.startsWith("<!-- MIT -->\n<!doctype html>"));
  assert.ok(
    html.includes("<title>A$&amp;B &lt;1&gt;.mid — NoctraMIDI</title>"),
  );
  assert.ok(
    html.includes('<script id="noctra-snapshot" type="application/json">'),
  );
  assert.ok(html.includes("console.log('ok');"));

  const match = html.match(
    /<script id="noctra-snapshot" type="application\/json">([\s\S]*?)<\/script>/,
  );
  assert.ok(match);
  const restored = parseSnapshot(match[1]);
  assert.equal(restored.name, "A$&B <1>.mid");
  assert.equal(parse(restored.bytes).notes.length, song.notes.length);
});

test("reviewFilename normalizes extensions cleanly", () => {
  assert.equal(reviewFilename("million.mid"), "million-review.html");
  assert.equal(reviewFilename("Song.MIDI"), "Song-review.html");
  assert.equal(reviewFilename("NoExt"), "NoExt-review.html");
  assert.equal(reviewFilename(""), "NoctraMIDI-review.html");
});
