import { parseMidi, writeMidi } from "midi-file";

const DEFAULT_US_PER_BEAT = 500_000; // 120 BPM
const DEFAULT_PPQ = 480;

const META_PRIORITY = new Set([
  "sequenceNumber",
  "text",
  "copyrightNotice",
  "trackName",
  "instrumentName",
  "lyrics",
  "marker",
  "cuePoint",
  "channelPrefix",
  "portPrefix",
  "smpteOffset",
  "timeSignature",
  "keySignature",
  "setTempo",
  "sequencerSpecific",
  "unknownMeta",
  "sysEx",
  "endSysEx",
]);

function cloneEvent(event) {
  const copy = {};
  for (const key of Object.keys(event)) {
    if (key === "deltaTime" || key === "running" || key === "byte9") continue;
    const val = event[key];
    if (key === "data" && val != null) {
      copy.data = Array.from(val);
    } else {
      copy[key] = val;
    }
  }
  return copy;
}

function cloneHeader(header) {
  const copy = { format: header.format ?? 1 };
  if (header.ticksPerBeat != null && header.ticksPerBeat > 0) {
    copy.ticksPerBeat = header.ticksPerBeat;
  } else if (header.framesPerSecond != null && header.ticksPerFrame != null) {
    copy.framesPerSecond = header.framesPerSecond;
    copy.ticksPerFrame = header.ticksPerFrame;
  } else {
    copy.ticksPerBeat = DEFAULT_PPQ;
  }
  return copy;
}

function snapExact(value) {
  const rounded = Math.round(value);
  return Math.abs(value - rounded) < 1e-9 ? rounded : value;
}

function buildTempoMap(rawTempoEvents, ppq, isSmpte) {
  if (isSmpte) {
    // Under SMPTE division, ppq = framesPerSecond * ticksPerFrame, so 1 beat = 1 second.
    const segments = [{ tick: 0, time: 0, usPerBeat: 1_000_000 }];
    return { segments, bpm: 60 };
  }

  const sorted = rawTempoEvents
    .filter((e) => e.usPerBeat > 0)
    .sort(
      (a, b) => a.absTick - b.absTick || a.track - b.track || a.order - b.order,
    );

  // Deduplicate same-tick tempo events (last event at a given tick wins).
  const deduped = [];
  for (const ev of sorted) {
    if (
      deduped.length > 0 &&
      deduped[deduped.length - 1].absTick === ev.absTick
    ) {
      deduped[deduped.length - 1] = ev;
    } else {
      deduped.push(ev);
    }
  }

  const initialUsPerBeat =
    deduped.length > 0 && deduped[0].absTick === 0
      ? deduped[0].usPerBeat
      : DEFAULT_US_PER_BEAT;

  const segments = [{ tick: 0, time: 0, usPerBeat: initialUsPerBeat }];
  for (const ev of deduped) {
    if (ev.absTick === 0) continue;
    const prev = segments[segments.length - 1];
    const dt = ev.absTick - prev.tick;
    const time = prev.time + (dt * prev.usPerBeat) / 1_000_000 / ppq;
    segments.push({ tick: ev.absTick, time, usPerBeat: ev.usPerBeat });
  }

  return { segments, bpm: 60_000_000 / initialUsPerBeat };
}

function buildMeters(rawTimeSigEvents) {
  const sorted = [...rawTimeSigEvents].sort(
    (a, b) => a.absTick - b.absTick || a.track - b.track || a.order - b.order,
  );

  const deduped = [];
  for (const ev of sorted) {
    if (
      deduped.length > 0 &&
      deduped[deduped.length - 1].absTick === ev.absTick
    ) {
      deduped[deduped.length - 1] = ev;
    } else {
      deduped.push(ev);
    }
  }

  const meters = [];
  if (deduped.length === 0 || deduped[0].absTick > 0) {
    meters.push({ start: 0, numerator: 4, denominator: 4 });
  }
  for (const ev of deduped) {
    meters.push({
      start: ev.absTick,
      numerator: ev.numerator,
      denominator: ev.denominator,
    });
  }
  return meters;
}

function makeTimeConverters(segments, ppq) {
  function seconds(tick) {
    if (tick <= 0) return 0;
    let lo = 0;
    let hi = segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (segments[mid].tick <= tick) lo = mid;
      else hi = mid - 1;
    }
    const seg = segments[lo];
    return seg.time + ((tick - seg.tick) * seg.usPerBeat) / 1_000_000 / ppq;
  }

  function tick(sec) {
    if (sec <= 0) return 0;
    let lo = 0;
    let hi = segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (segments[mid].time <= sec) lo = mid;
      else hi = mid - 1;
    }
    const seg = segments[lo];
    const value =
      seg.tick + ((sec - seg.time) * ppq * 1_000_000) / seg.usPerBeat;
    return snapExact(value);
  }

  return { seconds, tick };
}

function clampInt(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function eventSortPriority(event) {
  if (META_PRIORITY.has(event.type)) return 0;
  if (event.type === "noteOff") return 1;
  if (event.type === "noteOn") return 3;
  return 2; // programChange, controller, pitchBend, aftertouch
}

/**
 * Parse a Standard MIDI File into a NoctraMIDI song object.
 * @param {Uint8Array} bytes
 */
export function parse(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    if (ArrayBuffer.isView(bytes)) {
      bytes = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    } else {
      throw new TypeError("parse(bytes) expects a Uint8Array");
    }
  }
  if (bytes.length < 14) {
    throw new Error("Invalid MIDI data: file is shorter than 14-byte header");
  }

  const midi = parseMidi(bytes);
  const header = cloneHeader(midi.header);
  const isSmpte = header.ticksPerBeat == null;
  const ppq = isSmpte
    ? Math.max(1, header.framesPerSecond * header.ticksPerFrame)
    : header.ticksPerBeat;

  const trackCount = midi.tracks.length;
  const tracks = [];
  const trackEvents = [],
    trackEnds = [];
  const tempoEvents = [];
  const timeSigEvents = [];
  const rawNotes = [];

  for (let t = 0; t < trackCount; t++) {
    const events = midi.tracks[t];
    let absTick = 0;
    let trackName = "";
    let instrumentName = "";
    const preserved = [];
    const activeByKey = new Map();

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      absTick += ev.deltaTime;

      if (ev.type === "endOfTrack") {
        continue;
      }

      if (ev.type === "noteOn" && ev.velocity > 0) {
        const key = `${ev.channel}:${ev.noteNumber}`;
        let queue = activeByKey.get(key);
        if (!queue) {
          queue = [];
          activeByKey.set(key, queue);
        }
        queue.push({
          pitch: ev.noteNumber,
          start: absTick,
          velocity: ev.velocity,
          track: t,
          channel: ev.channel,
        });
        continue;
      }

      if (
        ev.type === "noteOff" ||
        (ev.type === "noteOn" && ev.velocity === 0)
      ) {
        const key = `${ev.channel}:${ev.noteNumber}`;
        const queue = activeByKey.get(key);
        if (queue && queue.length > 0) {
          const open = queue.shift();
          rawNotes.push({
            id: 0,
            pitch: open.pitch,
            start: open.start,
            duration: Math.max(1, absTick - open.start),
            velocity: open.velocity,
            track: open.track,
            channel: open.channel,
          });
        }
        continue;
      }

      if (ev.type === "trackName" && !trackName && ev.text && ev.text.trim()) {
        trackName = ev.text;
      } else if (
        ev.type === "instrumentName" &&
        !instrumentName &&
        ev.text &&
        ev.text.trim()
      ) {
        instrumentName = ev.text;
      } else if (ev.type === "setTempo") {
        tempoEvents.push({
          absTick,
          track: t,
          order: i,
          usPerBeat: ev.microsecondsPerBeat,
        });
      } else if (ev.type === "timeSignature") {
        timeSigEvents.push({
          absTick,
          track: t,
          order: i,
          numerator: ev.numerator,
          denominator: ev.denominator,
        });
      }

      preserved.push({
        absTick,
        order: i,
        event: cloneEvent(ev),
      });
    }

    // Close any dangling noteOn events at the end of the track.
    for (const queue of activeByKey.values()) {
      for (const open of queue) {
        rawNotes.push({
          id: 0,
          pitch: open.pitch,
          start: open.start,
          duration: Math.max(1, absTick - open.start),
          velocity: open.velocity,
          track: open.track,
          channel: open.channel,
        });
      }
    }

    tracks.push(trackName || instrumentName || `Track ${t + 1}`);
    trackEvents.push(preserved);
    trackEnds.push(absTick);
  }

  rawNotes.sort(
    (a, b) =>
      a.start - b.start ||
      a.pitch - b.pitch ||
      a.track - b.track ||
      a.channel - b.channel ||
      a.duration - b.duration,
  );
  for (let i = 0; i < rawNotes.length; i++) {
    rawNotes[i].id = i + 1;
  }

  const { segments, bpm } = buildTempoMap(tempoEvents, ppq, isSmpte);
  const meters = buildMeters(timeSigEvents);
  const { seconds, tick } = makeTimeConverters(segments, ppq);

  return {
    ppq,
    notes: rawNotes,
    tracks,
    seconds,
    tick,
    meters,
    bpm,
    _midi: {
      header,
      trackEvents,
      trackEnds,
      tempoSegments: segments,
    },
  };
}

/**
 * Encode a song (with an optional replacement notes array) back to a Standard MIDI File.
 * Preserves original PPQ, header format (upgrading format 0 to 1 only if notes target >1 track),
 * tempo changes, time/key signatures, track names, controllers, program changes, and other metadata.
 * @param {object} song
 * @param {Array<object>} [notesArray]
 * @returns {Uint8Array}
 */
export function encode(song, notesArray) {
  if (!song || typeof song !== "object") {
    throw new TypeError("encode(song, notesArray) expects a song object");
  }

  const notes = notesArray ?? song.notes ?? [];
  const meta = song._midi;

  let header;
  let trackBuckets;

  if (meta && Array.isArray(meta.trackEvents)) {
    header = cloneHeader(meta.header);
    trackBuckets = meta.trackEvents.map((events) =>
      events.map((entry) => ({
        absTick: entry.absTick,
        priority: eventSortPriority(entry.event),
        order: entry.order,
        event: cloneEvent(entry.event),
      })),
    );
  } else {
    // Fallback for synthetic songs without _midi metadata.
    const ppq = Math.max(1, Math.round(song.ppq ?? DEFAULT_PPQ));
    header = { format: 1, ticksPerBeat: ppq };
    const trackNames = Array.isArray(song.tracks) ? song.tracks : [];
    const baseCount = Math.max(1, trackNames.length);
    trackBuckets = Array.from({ length: baseCount }, (_, t) => {
      const bucket = [];
      if (trackNames[t]) {
        bucket.push({
          absTick: 0,
          priority: 0,
          order: 0,
          event: { meta: true, type: "trackName", text: String(trackNames[t]) },
        });
      }
      return bucket;
    });

    const bpm = Number.isFinite(song.bpm) && song.bpm > 0 ? song.bpm : 120;
    trackBuckets[0].push({
      absTick: 0,
      priority: 0,
      order: 1,
      event: {
        meta: true,
        type: "setTempo",
        microsecondsPerBeat: Math.round(60_000_000 / bpm),
      },
    });

    const meters =
      Array.isArray(song.meters) && song.meters.length > 0
        ? song.meters
        : [{ start: 0, numerator: 4, denominator: 4 }];
    meters.forEach((m, idx) => {
      trackBuckets[0].push({
        absTick: Math.max(0, Math.round(m.start ?? 0)),
        priority: 0,
        order: 2 + idx,
        event: {
          meta: true,
          type: "timeSignature",
          numerator: clampInt(m.numerator, 1, 255, 4),
          denominator: clampInt(m.denominator, 1, 128, 4),
          metronome: 24,
          thirtyseconds: 8,
        },
      });
    });
  }

  let syntheticOrder = 1_000_000;

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const track = Math.max(
      0,
      Math.floor(Number.isFinite(n.track) ? n.track : 0),
    );
    const channel = clampInt(n.channel, 0, 15, 0);
    const pitch = clampInt(n.pitch, 0, 127, 60);
    const velocity = clampInt(n.velocity, 1, 127, 96);
    const start = Math.max(
      0,
      Math.round(Number.isFinite(n.start) ? n.start : 0),
    );
    const duration = Math.max(
      1,
      Math.round(Number.isFinite(n.duration) ? n.duration : 1),
    );
    const end = start + duration;

    while (trackBuckets.length <= track) {
      const idx = trackBuckets.length;
      const name = song.tracks?.[idx];
      const bucket = [];
      if (name) {
        bucket.push({
          absTick: 0,
          priority: 0,
          order: 0,
          event: { meta: true, type: "trackName", text: String(name) },
        });
      }
      trackBuckets.push(bucket);
    }

    const orderBase = syntheticOrder;
    syntheticOrder += 2;

    trackBuckets[track].push({
      absTick: start,
      priority: 3,
      order: orderBase,
      event: {
        type: "noteOn",
        channel,
        noteNumber: pitch,
        velocity,
      },
    });
    trackBuckets[track].push({
      absTick: end,
      priority: 1,
      order: orderBase + 1,
      event: {
        type: "noteOff",
        channel,
        noteNumber: pitch,
        velocity: 0,
      },
    });
  }

  if (trackBuckets.length === 0) {
    trackBuckets.push([]);
  }
  if (header.format === 0 && trackBuckets.length > 1) {
    header.format = 1;
  }

  const outTracks = trackBuckets.map((bucket, index) => {
    bucket.sort((a, b) => {
      if (a.absTick !== b.absTick) return a.absTick - b.absTick;
      if (a.priority !== b.priority) return a.priority - b.priority;
      if (a.priority === 1 || a.priority === 3) {
        const chDiff = (a.event.channel ?? 0) - (b.event.channel ?? 0);
        if (chDiff !== 0) return chDiff;
        const pDiff = (a.event.noteNumber ?? 0) - (b.event.noteNumber ?? 0);
        if (pDiff !== 0) return pDiff;
      }
      return a.order - b.order;
    });

    const events = [];
    let prevTick = 0;
    for (const entry of bucket) {
      const ev = entry.event;
      ev.deltaTime = Math.max(0, entry.absTick - prevTick);
      prevTick = entry.absTick;
      events.push(ev);
    }
    events.push({
      deltaTime: Math.max(0, (meta?.trackEnds?.[index] ?? 0) - prevTick),
      meta: true,
      type: "endOfTrack",
    });
    return events;
  });

  header.numTracks = outTracks.length;
  const rawBytes = writeMidi(
    { header, tracks: outTracks },
    { running: false, useByte9ForNoteOff: false },
  );
  return new Uint8Array(rawBytes);
}

function buildTimedTrack(events) {
  events.sort(
    (a, b) =>
      a.absTick - b.absTick ||
      eventSortPriority(a.event) - eventSortPriority(b.event) ||
      a.order - b.order,
  );
  const out = [];
  let prev = 0;
  for (const item of events) {
    out.push({ ...item.event, deltaTime: Math.max(0, item.absTick - prev) });
    prev = item.absTick;
  }
  out.push({ deltaTime: 0, meta: true, type: "endOfTrack" });
  return out;
}

/**
 * Generate an original ~45-second two-hand piano nocturne in E minor
 * parsed through parse() so it returns the exact same song structure.
 */
export function sample() {
  const PPQ = 480;
  const BAR = PPQ * 4; // 1920 ticks (4/4)
  const BEAT = PPQ; // 480 ticks
  const EIGHTH = PPQ / 2; // 240 ticks

  const tempoTrack = [];
  const rhTrack = [];
  const lhTrack = [];
  let order = 0;

  const pushMeta = (absTick, event) =>
    tempoTrack.push({ absTick, order: order++, event });
  const pushNote = (list, channel, pitch, start, duration, velocity) => {
    list.push({
      absTick: start,
      order: order++,
      event: { type: "noteOn", channel, noteNumber: pitch, velocity },
    });
    list.push({
      absTick: start + duration,
      order: order++,
      event: { type: "noteOff", channel, noteNumber: pitch, velocity: 0 },
    });
  };
  const pushCC = (list, channel, absTick, controllerType, value) =>
    list.push({
      absTick,
      order: order++,
      event: { type: "controller", channel, controllerType, value },
    });

  // Conductor metadata: ~45.0s across 15 bars with gentle rubato & ritardando.
  pushMeta(0, { meta: true, type: "trackName", text: "Nocturne in E Minor" });
  pushMeta(0, {
    meta: true,
    type: "timeSignature",
    numerator: 4,
    denominator: 4,
    metronome: 24,
    thirtyseconds: 8,
  });
  pushMeta(0, { meta: true, type: "keySignature", key: 1, scale: 1 }); // E minor
  pushMeta(0, {
    meta: true,
    type: "text",
    text: "Original NoctraMIDI demo piece",
  });
  pushMeta(0, {
    meta: true,
    type: "setTempo",
    microsecondsPerBeat: Math.round(60_000_000 / 80), // 80 BPM (bars 1-4: 12.00s)
  });
  pushMeta(4 * BAR, {
    meta: true,
    type: "setTempo",
    microsecondsPerBeat: Math.round(60_000_000 / 82), // 82 BPM (bars 5-8: 11.71s)
  });
  pushMeta(8 * BAR, {
    meta: true,
    type: "setTempo",
    microsecondsPerBeat: Math.round(60_000_000 / 84), // 84 BPM (bars 9-12: 11.43s)
  });
  pushMeta(12 * BAR, {
    meta: true,
    type: "setTempo",
    microsecondsPerBeat: Math.round(60_000_000 / 78), // 78 BPM (bars 13-14: 6.15s)
  });
  pushMeta(14 * BAR, {
    meta: true,
    type: "setTempo",
    microsecondsPerBeat: Math.round(60_000_000 / 64), // 64 BPM (bar 15: 3.75s)
  });

  // Track setup: Acoustic Grand Piano on both hands with gentle stereo panning.
  rhTrack.push({
    absTick: 0,
    order: order++,
    event: { meta: true, type: "trackName", text: "Right Hand" },
  });
  rhTrack.push({
    absTick: 0,
    order: order++,
    event: { type: "programChange", channel: 0, programNumber: 0 },
  });
  pushCC(rhTrack, 0, 0, 10, 72); // subtle pan right
  pushCC(rhTrack, 0, 0, 7, 110); // volume

  lhTrack.push({
    absTick: 0,
    order: order++,
    event: { meta: true, type: "trackName", text: "Left Hand" },
  });
  lhTrack.push({
    absTick: 0,
    order: order++,
    event: { type: "programChange", channel: 1, programNumber: 0 },
  });
  pushCC(lhTrack, 1, 0, 10, 56); // subtle pan left
  pushCC(lhTrack, 1, 0, 7, 94); // softer accompaniment balance

  // Helper: flowing 8-eighth-note arpeggio with held bass root and sustain pedal.
  const arpBar = (barIndex, pitches, baseVel, swell, halfSplit = false) => {
    const start = barIndex * BAR;
    const wave = [0, 4, 8, 12, 10, 7, 3, -2];

    // Pedal lift & press at bar boundary (and mid-bar for split harmonies).
    if (start > 0) pushCC(lhTrack, 1, start - 10, 64, 0);
    pushCC(lhTrack, 1, start, 64, 127);
    if (halfSplit) {
      pushCC(lhTrack, 1, start + 2 * BEAT - 10, 64, 0);
      pushCC(lhTrack, 1, start + 2 * BEAT, 64, 127);
    }

    for (let i = 0; i < 8; i++) {
      const t = start + i * EIGHTH;
      const isBass = i === 0 || (halfSplit && i === 4);
      const dur = isBass
        ? halfSplit
          ? 2 * BEAT - 20
          : BAR - 20
        : Math.round(EIGHTH * 1.45);
      const v = clampInt(
        baseVel + wave[i] + (isBass ? 4 : 0) + swell,
        38,
        108,
        baseVel,
      );
      pushNote(lhTrack, 1, pitches[i], t, dur, v);
    }
  };

  // Helper: RH melodic events defined as [pitch | pitch[], beatOffset, beatDur, velocity].
  const melBar = (barIndex, items) => {
    const barStart = barIndex * BAR;
    for (const [pitchOrChord, offsetBeats, durBeats, vel] of items) {
      const t = barStart + Math.round(offsetBeats * BEAT);
      const dur = Math.max(120, Math.round(durBeats * BEAT) - 18);
      const pitches = Array.isArray(pitchOrChord)
        ? pitchOrChord
        : [pitchOrChord];
      pitches.forEach((p, idx) => {
        const isTop = idx === pitches.length - 1;
        const v = isTop ? vel : vel - 8;
        pushNote(rhTrack, 0, p, t, dur, clampInt(v, 40, 118, vel));
      });
    }
  };

  // Section 1: Opening Theme (Bars 1-4, 80 BPM)
  // Bar 1: Em9
  arpBar(0, [40, 47, 54, 55, 59, 55, 54, 47], 50, 0);
  melBar(0, [
    [71, 0, 1.5, 76],
    [69, 1.5, 0.5, 70],
    [67, 2, 1, 74],
    [66, 3, 1, 68],
  ]);

  // Bar 2: Cmaj9
  arpBar(1, [36, 43, 50, 52, 55, 52, 50, 43], 50, 2);
  melBar(1, [
    [64, 0, 2, 72],
    [67, 2, 1.5, 76],
    [69, 3.5, 0.5, 72],
  ]);

  // Bar 3: Am9
  arpBar(2, [33, 40, 47, 48, 52, 48, 47, 40], 52, 4);
  melBar(2, [
    [71, 0, 1, 78],
    [72, 1, 1, 82],
    [76, 2, 1.5, 86],
    [74, 3.5, 0.5, 78],
  ]);

  // Bar 4: B7sus4 -> B7
  arpBar(3, [35, 42, 47, 52, 35, 42, 45, 51], 52, 3, true);
  melBar(3, [
    [76, 0, 1, 80],
    [71, 1, 1, 74],
    [75, 2, 1.5, 78],
    [71, 3.5, 0.5, 70],
  ]);

  // Section 2: Answer / Flowering (Bars 5-8, 82 BPM)
  // Bar 5: Em9
  arpBar(4, [40, 47, 54, 55, 59, 55, 54, 47], 54, 4);
  melBar(4, [
    [[67, 79], 0, 1.5, 88],
    [78, 1.5, 0.5, 82],
    [76, 2, 1, 84],
    [71, 3, 1, 76],
  ]);

  // Bar 6: Dadd9/F#
  arpBar(5, [42, 45, 50, 52, 57, 52, 50, 45], 54, 6);
  melBar(5, [
    [74, 0, 2, 82],
    [76, 2, 1, 86],
    [78, 3, 1, 90],
  ]);

  // Bar 7: Gmaj9
  arpBar(6, [31, 38, 45, 47, 50, 47, 45, 38], 56, 8);
  melBar(6, [
    [[71, 81], 0, 1, 92],
    [79, 1, 1, 88],
    [74, 2, 1.5, 82],
    [76, 3.5, 0.5, 80],
  ]);

  // Bar 8: Cmaj9(#11 shimmer)
  arpBar(7, [36, 43, 47, 52, 55, 52, 47, 43], 55, 6);
  melBar(7, [
    [78, 0, 1, 86],
    [76, 1, 1, 82],
    [[67, 71], 2, 2, 76],
  ]);

  // Section 3: Soaring Bridge (Bars 9-12, 84 BPM)
  // Bar 9: Am9
  arpBar(8, [33, 40, 47, 48, 52, 55, 52, 48], 58, 8);
  melBar(8, [
    [[72, 76], 0, 1.5, 92],
    [79, 1.5, 0.5, 94],
    [76, 2, 1, 90],
    [74, 3, 0.5, 84],
    [72, 3.5, 0.5, 82],
  ]);

  // Bar 10: D13 / D9
  arpBar(9, [38, 45, 48, 54, 57, 54, 48, 45], 60, 10);
  melBar(9, [
    [[71, 78], 0, 1, 96],
    [76, 1, 1, 92],
    [74, 2, 1, 88],
    [[69, 72], 3, 1, 82],
  ]);

  // Bar 11: Gmaj9 -> Em9 (Peak!)
  arpBar(10, [31, 38, 45, 47, 40, 47, 54, 55], 62, 12, true);
  melBar(10, [
    [[74, 83], 0, 1.5, 102],
    [81, 1.5, 0.5, 96],
    [79, 2, 1, 94],
    [78, 3, 0.5, 88],
    [76, 3.5, 0.5, 86],
  ]);

  // Bar 12: F#m7b5 -> B7
  arpBar(11, [30, 36, 40, 45, 35, 42, 45, 51], 56, 4, true);
  melBar(11, [
    [76, 0, 1, 86],
    [72, 1, 1, 82],
    [[71, 75], 2, 2, 78],
  ]);

  // Section 4: Return & Resolution (Bars 13-14, 78 BPM)
  // Bar 13: Cmaj9
  arpBar(12, [36, 43, 50, 52, 55, 52, 50, 43], 50, 0);
  melBar(12, [
    [76, 0, 1.5, 76],
    [74, 1.5, 0.5, 72],
    [71, 2, 1, 70],
    [67, 3, 1, 66],
  ]);

  // Bar 14: Am7 -> B7
  arpBar(13, [33, 40, 43, 48, 35, 42, 45, 51], 46, -2, true);
  melBar(13, [
    [72, 0, 1, 70],
    [71, 1, 1, 66],
    [69, 2, 1, 62],
    [66, 3, 1, 58],
  ]);

  // Section 5: Final Cadence (Bar 15, 64 BPM) — Rolled Em(add9)
  const finalStart = 14 * BAR;
  pushCC(lhTrack, 1, finalStart - 10, 64, 0);
  pushCC(lhTrack, 1, finalStart, 64, 127);

  const finalLh = [
    [40, 0, 54],
    [47, 70, 50],
    [55, 140, 48],
    [59, 210, 46],
  ];
  for (const [pitch, offset, vel] of finalLh) {
    pushNote(lhTrack, 1, pitch, finalStart + offset, BAR - offset, vel);
  }
  pushNote(rhTrack, 0, 78, finalStart + 280, 440, 64); // tender F#5 appoggiatura
  pushNote(rhTrack, 0, 76, finalStart + 720, BAR - 720, 62); // resolves to E5
  pushCC(lhTrack, 1, 15 * BAR - 20, 64, 0);

  const tracks = [
    buildTimedTrack(tempoTrack),
    buildTimedTrack(rhTrack),
    buildTimedTrack(lhTrack),
  ];

  const bytes = new Uint8Array(
    writeMidi(
      {
        header: { format: 1, numTracks: tracks.length, ticksPerBeat: PPQ },
        tracks,
      },
      { running: false, useByte9ForNoteOff: false },
    ),
  );

  return parse(bytes);
}
