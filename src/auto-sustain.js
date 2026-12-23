// Pure deterministic virtual sustain-pedal inference for dry piano MIDI.
// Analyzes both hands together and emits sorted, non-overlapping integer-tick
// { start, end } pedal-down intervals (end exclusive) without mutating inputs.

const DEFAULT_PPQ = 480;
const LOOKAHEAD_CLUSTERS = 8;
const MAX_PEDAL_PCS = 6;
const MAX_LOW_PCS = 3;
const MAX_PEDAL_NOTES = 24;
const BASS_REGISTER_MAX = 59; // below middle C (C4 = 60)
const LOW_BASS_MAX = 54; // F#3 and below: acoustic mud threshold
const VERY_LOW_BASS_MAX = 47; // B2 and below: even 2nds get muddy

// Common triad, seventh, sixth, sus, and add9 chord pitch-class templates.
const CHORD_INTERVALS = [
  [0, 4, 7], // major
  [0, 3, 7], // minor
  [0, 3, 6], // dim
  [0, 4, 8], // aug
  [0, 2, 7], // sus2
  [0, 5, 7], // sus4
  [0, 4, 7, 10], // dom7
  [0, 4, 7, 11], // maj7
  [0, 3, 7, 10], // min7
  [0, 3, 6, 10], // m7b5
  [0, 3, 6, 9], // dim7
  [0, 2, 4, 7], // add9
  [0, 2, 3, 7], // madd9
  [0, 4, 7, 9], // 6
  [0, 3, 7, 9], // m6
];

// Deduplicated 12-bit masks for all roots and qualities.
const CHORD_MASKS = (() => {
  const seen = new Set();
  for (let root = 0; root < 12; root++) {
    for (const intervals of CHORD_INTERVALS) {
      let mask = 0;
      for (const iv of intervals) mask |= 1 << ((root + iv) % 12);
      seen.add(mask);
    }
  }
  return Array.from(seen);
})();

function pitchClass(pitch) {
  return ((pitch % 12) + 12) % 12;
}

function popcount12(mask) {
  let m = mask & 0xfff;
  let count = 0;
  while (m) {
    m &= m - 1;
    count++;
  }
  return count;
}

function fitsChordTemplate(mask) {
  const m = mask & 0xfff;
  if (popcount12(m) <= 2) return true;
  for (let i = 0; i < CHORD_MASKS.length; i++) {
    if ((m & CHORD_MASKS[i]) === m) return true;
  }
  return false;
}

function hasIntervalClass(mask, pc, targetIc) {
  const hi = (pc + targetIc) % 12;
  const lo = (pc + 12 - targetIc) % 12;
  return (mask & ((1 << hi) | (1 << lo))) !== 0;
}

function hasSemitoneClashBetween(maskA, maskB) {
  const a = maskA & 0xfff;
  const b = maskB & 0xfff;
  const up = ((a << 1) | (a >>> 11)) & 0xfff;
  const down = ((a >>> 1) | (a << 11)) & 0xfff;
  return ((up | down) & b) !== 0;
}

function hasWholeStepClashBetween(maskA, maskB) {
  const a = maskA & 0xfff;
  const b = maskB & 0xfff;
  const up = ((a << 2) | (a >>> 10)) & 0xfff;
  const down = ((a >>> 2) | (a << 10)) & 0xfff;
  return ((up | down) & b) !== 0;
}

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function localBeatSeconds(secondsFn, ppq, tick) {
  const base = Math.max(0, tick);
  const dt = secondsFn(base + ppq) - secondsFn(base);
  return dt > 0.05 && dt < 10 ? dt : 0.5;
}

function barTicksForMeter(meter, ppq) {
  const num = meter && meter.numerator > 0 ? meter.numerator : 4;
  const den = meter && meter.denominator > 0 ? meter.denominator : 4;
  return Math.max(ppq, Math.round(((num * 4) / den) * ppq));
}

function toSecondsFn(song, ppq) {
  if (song && typeof song.seconds === "function") {
    return (t) => song.seconds(t);
  }
  return (t) => (Math.max(0, t) * 0.5) / ppq;
}

function toTickFn(song, ppq) {
  if (song && typeof song.tick === "function") {
    return (s) => song.tick(s);
  }
  return (s) => (Math.max(0, s) * ppq) / 0.5;
}

function buildNotes(ordered, secondsFn) {
  const notes = new Array(ordered.length);
  for (let i = 0; i < ordered.length; i++) {
    const n = ordered[i];
    const start = Math.max(0, n.start);
    const duration = Math.max(1, n.duration);
    const end = start + duration;
    const startSec = secondsFn(start);
    const endSec = secondsFn(end);
    notes[i] = {
      pitch: n.pitch,
      pc: pitchClass(n.pitch),
      start,
      end,
      startSec,
      endSec,
      durSec: Math.max(0, endSec - startSec),
      velocity: n.velocity ?? 64,
    };
  }
  return notes;
}

// Group near-simultaneous notes from both hands together into onset clusters.
// The window adapts to local tempo and recent IOI, capped from the cluster
// start so rolling sequences cannot chain across a measure.
function buildClusters(notes, secondsFn, ppq) {
  const clusters = [];
  let i = 0;
  let refIoi = 0;

  while (i < notes.length) {
    const first = notes[i];
    const beatSec = localBeatSeconds(secondsFn, ppq, first.start);
    let winSec = clamp(beatSec * 0.085, 0.028, 0.065);
    if (refIoi > 0) winSec = Math.min(winSec, Math.max(0.02, refIoi * 0.42));
    const maxSpanSec = Math.min(0.1, winSec * 1.6);

    const group = [first];
    let lastStartSec = first.startSec;
    let j = i + 1;
    while (j < notes.length) {
      const candidate = notes[j];
      if (candidate.start === first.start) {
        group.push(candidate);
        j++;
        continue;
      }
      if (
        candidate.startSec - lastStartSec <= winSec &&
        candidate.startSec - first.startSec <= maxSpanSec
      ) {
        group.push(candidate);
        lastStartSec = candidate.startSec;
        j++;
        continue;
      }
      break;
    }

    let end = first.end;
    let endSec = first.endSec;
    let minEnd = first.end;
    let maxDurSec = first.durSec;
    let bass = first.pitch;
    let top = first.pitch;
    let pcs = 0;
    let lowPcs = 0;
    let veryLowPcs = 0;
    let bassPcs = 0;
    let velSum = 0;

    for (let k = 0; k < group.length; k++) {
      const n = group[k];
      if (n.end > end) end = n.end;
      if (n.endSec > endSec) endSec = n.endSec;
      if (n.end < minEnd) minEnd = n.end;
      if (n.durSec > maxDurSec) maxDurSec = n.durSec;
      if (n.pitch < bass) bass = n.pitch;
      if (n.pitch > top) top = n.pitch;
      const bit = 1 << n.pc;
      pcs |= bit;
      if (n.pitch <= BASS_REGISTER_MAX) bassPcs |= bit;
      if (n.pitch <= LOW_BASS_MAX) lowPcs |= bit;
      if (n.pitch <= VERY_LOW_BASS_MAX) veryLowPcs |= bit;
      velSum += n.velocity;
    }

    if (clusters.length > 0) {
      const ioi = first.startSec - clusters[clusters.length - 1].startSec;
      if (ioi > 0.03 && ioi < 1.5) {
        refIoi = refIoi > 0 ? refIoi * 0.7 + ioi * 0.3 : ioi;
      }
    }

    clusters.push({
      start: first.start,
      end,
      minEnd,
      startSec: first.startSec,
      endSec,
      maxDurSec,
      beatSec,
      noteCount: group.length,
      bass,
      bassPc: pitchClass(bass),
      top,
      pcs,
      pcCount: popcount12(pcs),
      bassPcs,
      lowPcs,
      veryLowPcs,
      avgVel: velSum / group.length,
      ioiNext: Infinity,
      silenceNext: Infinity,
      isStaccato: false,
      isChromatic: false,
    });

    i = j;
  }

  for (let c = 0; c < clusters.length - 1; c++) {
    const cur = clusters[c];
    const next = clusters[c + 1];
    cur.ioiNext = next.startSec - cur.startSec;
    cur.silenceNext = next.startSec - cur.endSec;
  }

  return clusters;
}

// Mark detached staccato clusters in O(C). Crisp short hits stay dry; slightly
// detached broken-chord tones (e.g. 50% duty arpeggio) remain eligible.
function markStaccato(clusters) {
  for (let i = 0; i < clusters.length; i++) {
    const c = clusters[i];
    const hasNext = i + 1 < clusters.length;
    const phraseGapSec = Math.max(0.28, c.beatSec * 0.65);
    const beforePhraseGap = !hasNext || c.silenceNext >= phraseGapSec;
    const veryShort = c.maxDurSec <= Math.min(0.1, c.beatSec * 0.24);
    const modShort = c.maxDurSec <= Math.min(0.18, c.beatSec * 0.36);

    if (beforePhraseGap) {
      // Do not treat the final note of a phrase as staccato just because a rest
      // follows it; only keep genuinely crisp standalone hits dry.
      const prevStaccato = i > 0 && clusters[i - 1].isStaccato;
      if (veryShort && c.minEnd === c.end) {
        c.isStaccato = true;
      } else if (prevStaccato && modShort) {
        c.isStaccato = true;
      }
      continue;
    }

    const duty = c.ioiNext > 0 ? c.maxDurSec / c.ioiNext : 1;

    if (
      veryShort &&
      duty <= 0.48 &&
      c.silenceNext >= Math.max(0.035, c.maxDurSec * 0.5)
    ) {
      c.isStaccato = true;
      continue;
    }
    if (modShort && duty <= 0.4 && c.silenceNext >= c.maxDurSec * 0.85) {
      c.isStaccato = true;
      continue;
    }
    // Detached chord hits separated by clear silence.
    if (
      c.pcCount >= 2 &&
      modShort &&
      duty <= 0.52 &&
      c.silenceNext >= Math.max(0.06, c.maxDurSec * 0.7)
    ) {
      c.isStaccato = true;
      continue;
    }
    // Moderate detached note that does not fit a consonant broken chord ahead.
    if (
      modShort &&
      duty <= 0.52 &&
      c.silenceNext >= Math.max(0.045, c.maxDurSec * 0.6)
    ) {
      if (!hasBrokenChordLookahead(clusters, i)) {
        c.isStaccato = true;
      }
    }
  }
}

// Mark chromatic runs (>= 3 consecutive semitone steps with brisk, bounded IOI)
// in O(C) so semitone runs are preserved cleanly without pedal mud.
function markChromaticRuns(clusters) {
  const n = clusters.length;
  if (n < 4) return;

  let runStart = 0;
  let dir = 0;
  let stepCount = 0;

  const flush = (endIdx) => {
    if (stepCount >= 3) {
      for (let k = runStart; k <= endIdx; k++) {
        clusters[k].isChromatic = true;
      }
    }
    stepCount = 0;
    dir = 0;
  };

  for (let i = 1; i < n; i++) {
    const prev = clusters[i - 1];
    const cur = clusters[i];
    const step = cur.top - prev.top;
    const sameSingleVoice = prev.pcCount <= 2 && cur.pcCount <= 2;
    const brisk = prev.ioiNext <= Math.max(0.45, prev.beatSec * 0.9);
    const sameDir = dir === 0 || step === dir;

    if (sameSingleVoice && brisk && Math.abs(step) === 1 && sameDir) {
      if (stepCount === 0) {
        runStart = i - 1;
        dir = step;
      }
      stepCount++;
    } else {
      flush(i - 1);
      if (sameSingleVoice && brisk && Math.abs(step) === 1) {
        runStart = i - 1;
        dir = step;
        stepCount = 1;
      }
    }
  }
  flush(n - 1);
}

// Bounded lookahead to detect whether upcoming notes form a broken chord /
// consonant continuation with cluster index `idx`.
function hasBrokenChordLookahead(clusters, idx) {
  const start = clusters[idx];
  const windowSec = clamp(start.beatSec * 2.2, 0.7, 1.8);
  let combined = start.pcs;
  let distinctAhead = 0;
  let maxEndSec = start.endSec;

  const limit = Math.min(clusters.length, idx + 1 + LOOKAHEAD_CLUSTERS);
  for (let k = idx + 1; k < limit; k++) {
    const next = clusters[k];
    if (next.startSec - start.startSec > windowSec) break;
    if (next.isChromatic) break;
    const gap = next.startSec - maxEndSec;
    if (gap > Math.max(0.28, start.beatSec * 0.65)) break;

    const merged = combined | next.pcs;
    if (!fitsChordTemplate(merged)) break;
    if (hasSemitoneClashBetween(start.veryLowPcs, next.pcs)) break;
    if (hasWholeStepClashBetween(start.veryLowPcs, next.veryLowPcs)) break;

    if ((next.pcs & ~start.pcs) !== 0 || next.bass !== start.bass) {
      distinctAhead++;
    }
    combined = merged;
    if (next.endSec > maxEndSec) maxEndSec = next.endSec;
    if (distinctAhead >= 1 && popcount12(combined) >= 2) return true;
  }

  return false;
}

// Detect a brief upper-register non-chord passing/neighbor tone that resolves
// right back into the established anchor harmony, avoiding pedal flutter.
function isPassingTone(clusters, idx, state) {
  const cur = clusters[idx];
  if (cur.pcCount !== 1 || cur.avgVel > 105) return false;
  if (cur.bass <= BASS_REGISTER_MAX) return false;
  if (cur.maxDurSec > Math.max(0.32, cur.beatSec * 0.62)) return false;

  const next = clusters[idx + 1];
  if (!next || next.isStaccato || next.isChromatic) return false;

  const gap = next.startSec - state.maxSoundingEndSec;
  if (gap > Math.max(0.28, cur.beatSec * 0.65)) return false;
  if (next.startSec - cur.startSec > Math.max(0.42, cur.beatSec * 0.85)) {
    return false;
  }

  // Next cluster must return cleanly inside the anchor harmony and not shift bass.
  if ((next.pcs & ~state.anchorPcs) !== 0) return false;
  if (
    next.bass <= BASS_REGISTER_MAX &&
    next.bass <= state.bass &&
    next.bassPc !== state.bassPc
  ) {
    return false;
  }

  // Avoid absorbing repeated non-chord notes as passing tones.
  if (popcount12(state.pedalPcs | cur.pcs) > MAX_PEDAL_PCS) return false;
  return true;
}

function isBassChange(cur, state) {
  if (cur.bass > BASS_REGISTER_MAX) return false;
  if (cur.bassPc === state.bassPc) return false;

  // Descending or same-height bass note with a new pitch class.
  if (cur.bass <= state.bass) return true;

  // Ascending note inside a clean chord (arpeggio / broken chord) is NOT a bass change.
  const merged = state.anchorPcs | cur.pcs;
  if (
    fitsChordTemplate(merged) &&
    !hasSemitoneClashBetween(state.bassPcs, cur.bassPcs)
  ) {
    return false;
  }

  // Incompatible low note in the bass register signals a harmony/bass change.
  return true;
}

function isHarmonicChange(cur, state) {
  if (hasSemitoneClashBetween(state.lowPcs, cur.pcs)) return true;
  if (hasWholeStepClashBetween(state.veryLowPcs, cur.veryLowPcs)) return true;

  const mergedAnchor = state.anchorPcs | cur.pcs;
  if (hasSemitoneClashBetween(state.anchorPcs, cur.pcs)) return true;
  if (!fitsChordTemplate(mergedAnchor)) return true;

  return false;
}

/**
 * Infer virtual sustain-pedal intervals for dry piano MIDI.
 * @param {object} song - NoctraMIDI song with ppq, seconds(tick), tick(sec), meters
 * @param {Array<object>} ordered - notes sorted by start tick
 * @returns {Array<{start:number, end:number}>} sorted, non-overlapping integer ticks (end exclusive)
 */
export function inferPedal(song, ordered) {
  if (!Array.isArray(ordered) || ordered.length === 0) return [];

  const ppq = Math.max(1, song?.ppq || DEFAULT_PPQ);
  const secondsFn = toSecondsFn(song, ppq);
  const tickFn = toTickFn(song, ppq);
  const meters =
    Array.isArray(song?.meters) && song.meters.length > 0
      ? song.meters
      : [{ start: 0, numerator: 4, denominator: 4 }];

  const notes = buildNotes(ordered, secondsFn);
  const clusters = buildClusters(notes, secondsFn, ppq);
  if (clusters.length === 0) return [];

  markChromaticRuns(clusters);
  markStaccato(clusters);

  const intervals = [];
  let prevIntervalEnd = 0;
  let meterIdx = 0;
  let state = null;

  const currentBarTicks = (tick) => {
    while (meterIdx + 1 < meters.length && meters[meterIdx + 1].start <= tick) {
      meterIdx++;
    }
    return barTicksForMeter(meters[meterIdx], ppq);
  };

  const emitClose = (closeTickRaw) => {
    if (!state) return;
    const closeTick = Math.min(state.maxEndTick, Math.round(closeTickRaw));
    // Only emit when the pedal strictly extends at least one released note.
    if (state.firstReleaseTick < closeTick) {
      const startTick = Math.max(prevIntervalEnd, state.rawStart);
      if (startTick >= 0 && startTick < closeTick) {
        intervals.push({ start: startTick, end: closeTick });
        prevIntervalEnd = closeTick;
      }
    }
    state = null;
  };

  const openPedal = (c, i) => {
    const barTicks = currentBarTicks(c.start);
    const maxSec = clamp(c.beatSec * 6, 2.5, 5.0);
    const maxSecEndTick = Math.round(tickFn(c.startSec + maxSec));
    const maxBarEndTick = c.start + barTicks * 2;
    state = {
      // Allow the previous keys to damp before catching the new harmony.
      // This also protects note-offs exactly on the next attack.
      rawStart:
        i && clusters[i - 1].silenceNext < 0.25
          ? Math.min(
              c.minEnd,
              Math.max(c.start + 1, Math.round(tickFn(c.startSec + 0.035))),
            )
          : c.start,
      startSec: c.startSec,
      maxEndTick: Math.max(
        c.start + ppq,
        Math.min(maxSecEndTick, maxBarEndTick),
      ),
      minChangeSec: clamp(c.beatSec * 0.34, 0.14, 0.24),
      firstReleaseTick: c.minEnd,
      maxSoundingEnd: c.end,
      maxSoundingEndSec: c.endSec,
      bass: c.bass,
      bassPc: c.bassPc,
      bassPcs: c.bassPcs,
      lowPcs: c.lowPcs,
      veryLowPcs: c.veryLowPcs,
      anchorPcs: c.pcs,
      pedalPcs: c.pcs,
      noteCount: c.noteCount,
    };
  };

  const extendState = (c, isPassing) => {
    if (c.minEnd < state.firstReleaseTick) state.firstReleaseTick = c.minEnd;
    if (c.end > state.maxSoundingEnd) {
      state.maxSoundingEnd = c.end;
      state.maxSoundingEndSec = c.endSec;
    }
    state.pedalPcs |= c.pcs;
    state.bassPcs |= c.bassPcs;
    state.lowPcs |= c.lowPcs;
    state.veryLowPcs |= c.veryLowPcs;
    state.noteCount += c.noteCount;
    if (!isPassing) {
      state.anchorPcs |= c.pcs;
      if (c.bass < state.bass) {
        state.bass = c.bass;
        state.bassPc = c.bassPc;
      }
    }
  };

  const shouldOpen = (c, idx) => {
    if (
      c.isStaccato ||
      c.isChromatic ||
      c.pcCount > MAX_PEDAL_PCS ||
      c.noteCount > MAX_PEDAL_NOTES
    )
      return false;
    // A played-out block chord may ring right up to the next chord,
    // even when the two harmonies must never share a pedal.
    const next = clusters[idx + 1];
    if (
      c.pcCount >= 3 &&
      next?.pcCount >= 2 &&
      !next.isStaccato &&
      c.maxDurSec >= c.ioiNext * 0.55 &&
      c.silenceNext > 0 &&
      c.silenceNext < Math.max(0.28, c.beatSec * 0.65)
    )
      return true;
    // Internal staggered release inside the grouped chord itself.
    if (c.minEnd < c.end) return true;
    return hasBrokenChordLookahead(clusters, idx);
  };

  for (let i = 0; i < clusters.length; i++) {
    const c = clusters[i];

    if (!state) {
      if (shouldOpen(c, i)) openPedal(c, i);
      continue;
    }

    const phraseGapSec = Math.max(0.28, c.beatSec * 0.65);
    const silenceGap = c.startSec - state.maxSoundingEndSec;
    const spanSec = c.startSec - state.startSec;

    // 1. Phrase gap: lift cleanly at the end of the sounding phrase.
    if (silenceGap >= phraseGapSec) {
      emitClose(state.maxSoundingEnd);
      if (shouldOpen(c, i)) openPedal(c, i);
      continue;
    }

    // 2. Staccato or chromatic run begins: lift cleanly before it.
    if (c.isStaccato || c.isChromatic) {
      emitClose(Math.min(state.maxSoundingEnd, c.start));
      continue;
    }

    // 3. Bounded buildup limit (time, bar span, note count, or pitch-class density).
    const hitBuildup =
      c.start >= state.maxEndTick ||
      state.noteCount + c.noteCount > MAX_PEDAL_NOTES ||
      popcount12(state.pedalPcs | c.pcs) > MAX_PEDAL_PCS ||
      popcount12(state.lowPcs | c.lowPcs) > MAX_LOW_PCS;

    if (hitBuildup) {
      emitClose(c.start);
      if (shouldOpen(c, i)) openPedal(c, i);
      continue;
    }

    // 4. Bass change, dissonance, or harmony change.
    const bassChanged = isBassChange(c, state);
    const harmonyChanged = !bassChanged && isHarmonicChange(c, state);

    if (bassChanged || harmonyChanged) {
      if (!bassChanged && isPassingTone(clusters, i, state)) {
        extendState(c, true);
        continue;
      }

      // Avoid rapid flutter on non-bass micro-events right after opening.
      if (
        !bassChanged &&
        spanSec < state.minChangeSec &&
        !hasIntervalClass(state.lowPcs, c.bassPc, 1)
      ) {
        extendState(c, true);
        continue;
      }

      emitClose(c.start);
      if (shouldOpen(c, i)) openPedal(c, i);
      continue;
    }

    extendState(c, false);
  }

  // Close any open pedal at the last sounding note end (no trailing overhang).
  if (state) {
    emitClose(state.maxSoundingEnd);
  }

  return intervals;
}
