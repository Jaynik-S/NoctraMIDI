// Pure deterministic client-side left/right hand separation for piano MIDI.
// Uses onset-slice clustering + Viterbi dynamic programming over physical hand
// span, register priors, active-hold awareness, and melodic continuity.
// Never mutates input song or notes.

const DEFAULT_PPQ = 480;
const CHORD_GAP_SEC = 0.032;
const CHORD_SPAN_SEC = 0.055;
const MAX_HOLD_SEC = 1.2;
const RESET_GAP_SEC = 2.5;
const DEFAULT_LEFT_POS = 48; // C3
const DEFAULT_RIGHT_POS = 72; // C5
const MAX_SPLITS = 12;

export const HAND_COLORS = Object.freeze({
  L: "#ffae66",
  R: "#68cefa",
});

function toSecondsFn(song) {
  if (song && typeof song.seconds === "function") {
    return (t) => song.seconds(t);
  }
  const ppq = Math.max(1, song?.ppq || DEFAULT_PPQ);
  return (t) => (Math.max(0, t) * 0.5) / ppq;
}

function buildSlices(ordered, secondsFn) {
  const piano = [];
  for (let i = 0; i < ordered.length; i++) {
    const n = ordered[i];
    if (!n || n.channel === 9 || !Number.isFinite(n.pitch)) continue;
    const start = Math.max(0, n.start);
    const end = start + Math.max(1, n.duration);
    piano.push({
      id: n.id,
      pitch: n.pitch,
      start,
      startSec: secondsFn(start),
      endSec: secondsFn(end),
    });
  }
  if (!piano.length) return [];

  piano.sort(
    (a, b) =>
      a.start - b.start || a.pitch - b.pitch || (a.id ?? 0) - (b.id ?? 0),
  );

  const slices = [];
  let i = 0;
  while (i < piano.length) {
    const first = piano[i];
    const group = [first];
    let lastSec = first.startSec;
    let j = i + 1;
    while (j < piano.length) {
      const next = piano[j];
      if (
        next.start === first.start ||
        (next.startSec - lastSec <= CHORD_GAP_SEC &&
          next.startSec - first.startSec <= CHORD_SPAN_SEC)
      ) {
        group.push(next);
        lastSec = next.startSec;
        j++;
      } else {
        break;
      }
    }
    group.sort((a, b) => a.pitch - b.pitch || a.start - b.start);
    slices.push({
      notes: group,
      startSec: first.startSec,
    });
    i = j;
  }
  return slices;
}

function candidateSplits(notes) {
  const k = notes.length;
  if (k <= MAX_SPLITS - 1) {
    const splits = [0];
    for (let s = 1; s < k; s++) {
      // Avoid splitting identical simultaneous pitches across both hands.
      if (notes[s - 1].pitch !== notes[s].pitch) splits.push(s);
    }
    splits.push(k);
    return splits;
  }

  // Cap states for dense synthetic chords while preserving musically useful cuts.
  const set = new Set([0, k, Math.floor(k / 2)]);
  let middle = 0;
  while (middle < k && notes[middle].pitch < 60) middle++;
  for (let d = -2; d <= 2; d++) {
    const idx = middle + d;
    if (idx > 0 && idx < k && notes[idx - 1].pitch !== notes[idx].pitch) {
      set.add(idx);
    }
  }
  const gaps = [];
  for (let s = 1; s < k; s++) {
    const gap = notes[s].pitch - notes[s - 1].pitch;
    if (gap > 0) gaps.push([gap, s]);
  }
  gaps.sort((a, b) => b[0] - a[0]);
  for (let i = 0; i < gaps.length && set.size < MAX_SPLITS; i++) {
    set.add(gaps[i][1]);
  }
  return Array.from(set).sort((a, b) => a - b);
}

function spanCost(span, count) {
  let cost = 0;
  if (span <= 7) {
    cost += span * 0.08;
  } else if (span <= 12) {
    cost += 0.56 + (span - 7) * 0.38;
  } else if (span <= 15) {
    cost += 2.46 + (span - 12) * 3.8;
  } else {
    cost += 13.86 + (span - 15) * 18;
  }
  if (count > 5) cost += (count - 5) * 20;
  return cost;
}

function leftPrior(pitch) {
  if (pitch <= 59) return 0;
  if (pitch <= 69) return (pitch - 59) * 0.45;
  return 4.5 + (pitch - 69) * 1.6;
}

function rightPrior(pitch) {
  if (pitch >= 60) return 0;
  if (pitch >= 50) return (60 - pitch) * 0.45;
  return 4.5 + (50 - pitch) * 1.6;
}

function sliceCost(notes, s) {
  const k = notes.length;
  let cost = 0;

  if (s > 0) {
    const span = notes[s - 1].pitch - notes[0].pitch;
    cost += spanCost(span, s);
    let prior = 0;
    for (let i = 0; i < s; i++) prior += leftPrior(notes[i].pitch);
    cost += prior / Math.sqrt(s);
  }

  if (s < k) {
    const count = k - s;
    const span = notes[k - 1].pitch - notes[s].pitch;
    cost += spanCost(span, count);
    let prior = 0;
    for (let i = s; i < k; i++) prior += rightPrior(notes[i].pitch);
    cost += prior / Math.sqrt(count);
  }

  if (s > 0 && s < k) {
    const gap = notes[s].pitch - notes[s - 1].pitch;
    if (gap <= 4) cost += 2.2;
    else if (gap <= 7) cost += 0.8;
  }

  return cost;
}

function moveCost(dist, dt) {
  const recency = 1 / (1 + dt / 0.45);
  if (dist <= 5) return recency * dist * 0.14;
  if (dist <= 12) return recency * (0.7 + (dist - 5) * 0.42);
  return recency * (3.64 + (dist - 12) * 0.95);
}

function effectiveDt(curSec, onsetSec, endSec) {
  const activeUntil = Math.max(
    onsetSec,
    Math.min(endSec, onsetSec + MAX_HOLD_SEC),
  );
  return Math.max(0.02, curSec - activeUntil);
}

/**
 * Separate piano notes into Left ("L") and Right ("R") hands.
 * @param {object} song - NoctraMIDI song with seconds(tick) and ppq
 * @param {Array<object>} ordered - notes (typically sorted by start tick)
 * @returns {Map<number, "L" | "R">} map from note.id to "L" or "R"
 */
export function separateHands(song, ordered) {
  const result = new Map();
  if (!Array.isArray(ordered) || ordered.length === 0) return result;

  const secondsFn = toSecondsFn(song);
  const slices = buildSlices(ordered, secondsFn);
  if (slices.length === 0) return result;

  const sliceSplits = new Array(slices.length);
  const backpointers = new Array(slices.length);

  let prevStates = [
    {
      split: -1,
      cost: 0,
      leftPos: DEFAULT_LEFT_POS,
      rightPos: DEFAULT_RIGHT_POS,
      leftTime: -Infinity,
      rightTime: -Infinity,
      leftEndSec: -Infinity,
      rightEndSec: -Infinity,
      onlySide: null,
      onlyPitch: 60,
      sliceSec: -Infinity,
    },
  ];

  for (let t = 0; t < slices.length; t++) {
    const { notes, startSec } = slices[t];
    const k = notes.length;
    const splits = candidateSplits(notes);
    sliceSplits[t] = splits;

    const curStates = new Array(splits.length);
    const bp = new Int16Array(splits.length);

    for (let si = 0; si < splits.length; si++) {
      const s = splits[si];
      const hasL = s > 0;
      const hasR = s < k;
      const unary = sliceCost(notes, s);

      let curLeftCenter = 0;
      let curLeftHigh = 0;
      let curLeftEnd = startSec;
      if (hasL) {
        curLeftHigh = notes[s - 1].pitch;
        curLeftCenter = (notes[0].pitch + curLeftHigh) * 0.5;
        for (let i = 0; i < s; i++) {
          if (notes[i].endSec > curLeftEnd) curLeftEnd = notes[i].endSec;
        }
      }

      let curRightCenter = 0;
      let curRightLow = 0;
      let curRightEnd = startSec;
      if (hasR) {
        curRightLow = notes[s].pitch;
        curRightCenter = (curRightLow + notes[k - 1].pitch) * 0.5;
        for (let i = s; i < k; i++) {
          if (notes[i].endSec > curRightEnd) curRightEnd = notes[i].endSec;
        }
      }

      const curOnlySide = hasL && !hasR ? "L" : hasR && !hasL ? "R" : null;
      const curOnlyPitch = hasL && !hasR ? curLeftCenter : curRightCenter;

      let bestCost = Infinity;
      let bestPrevIdx = 0;

      for (let pi = 0; pi < prevStates.length; pi++) {
        const prev = prevStates[pi];
        let trans = 0;

        // Small overhead for splitting a slice across two hands only when at
        // least one hand wasn't already recently active.
        if (
          hasL &&
          hasR &&
          (prev.leftTime === -Infinity ||
            prev.rightTime === -Infinity ||
            startSec - prev.leftTime > 0.8 ||
            startSec - prev.rightTime > 0.8)
        ) {
          trans += 0.35;
        }

        if (hasL && prev.leftTime !== -Infinity) {
          const dtL = effectiveDt(startSec, prev.leftTime, prev.leftEndSec);
          trans += moveCost(Math.abs(curLeftCenter - prev.leftPos), dtL);
        }
        if (hasR && prev.rightTime !== -Infinity) {
          const dtR = effectiveDt(startSec, prev.rightTime, prev.rightEndSec);
          trans += moveCost(Math.abs(curRightCenter - prev.rightPos), dtR);
        }

        // Penalize rapid hand crossing over the other hand's active position.
        if (hasL && prev.rightTime !== -Infinity) {
          const dtR = effectiveDt(startSec, prev.rightTime, prev.rightEndSec);
          if (dtR < 0.5 && curLeftHigh > prev.rightPos) {
            const cross = curLeftHigh - prev.rightPos;
            trans += (1 / (1 + dtR / 0.25)) * (2.5 + cross * 0.9);
          }
        }
        if (hasR && prev.leftTime !== -Infinity) {
          const dtL = effectiveDt(startSec, prev.leftTime, prev.leftEndSec);
          if (dtL < 0.5 && curRightLow < prev.leftPos) {
            const cross = prev.leftPos - curRightLow;
            trans += (1 / (1 + dtL / 0.25)) * (2.5 + cross * 0.9);
          }
        }

        // Discourage unnecessary hand-switching between close consecutive
        // single-hand notes (e.g. a solo melody dipping across middle C).
        if (
          curOnlySide &&
          prev.onlySide &&
          curOnlySide !== prev.onlySide &&
          startSec - prev.sliceSec < 0.45
        ) {
          const step = Math.abs(curOnlyPitch - prev.onlyPitch);
          if (step <= 7) {
            const recency =
              1 / (1 + Math.max(0.02, startSec - prev.sliceSec) / 0.45);
            trans += recency * 2.1;
          }
        }

        const total = prev.cost + trans + unary;
        if (total < bestCost) {
          bestCost = total;
          bestPrevIdx = pi;
        }
      }

      const best = prevStates[bestPrevIdx];
      let nextLeftPos = best.leftPos;
      let nextLeftTime = best.leftTime;
      let nextLeftEnd = best.leftEndSec;
      if (hasL) {
        nextLeftPos = curLeftCenter;
        nextLeftTime = startSec;
        nextLeftEnd = curLeftEnd;
      } else if (
        nextLeftTime !== -Infinity &&
        startSec - nextLeftTime > RESET_GAP_SEC
      ) {
        nextLeftPos = nextLeftPos * 0.8 + DEFAULT_LEFT_POS * 0.2;
      }

      let nextRightPos = best.rightPos;
      let nextRightTime = best.rightTime;
      let nextRightEnd = best.rightEndSec;
      if (hasR) {
        nextRightPos = curRightCenter;
        nextRightTime = startSec;
        nextRightEnd = curRightEnd;
      } else if (
        nextRightTime !== -Infinity &&
        startSec - nextRightTime > RESET_GAP_SEC
      ) {
        nextRightPos = nextRightPos * 0.8 + DEFAULT_RIGHT_POS * 0.2;
      }

      bp[si] = bestPrevIdx;
      curStates[si] = {
        split: s,
        cost: bestCost,
        leftPos: nextLeftPos,
        rightPos: nextRightPos,
        leftTime: nextLeftTime,
        rightTime: nextRightTime,
        leftEndSec: nextLeftEnd,
        rightEndSec: nextRightEnd,
        onlySide: curOnlySide,
        onlyPitch: curOnlyPitch,
        sliceSec: startSec,
      };
    }

    backpointers[t] = bp;
    prevStates = curStates;
  }

  // Backtrack from best final state.
  let bestIdx = 0;
  for (let i = 1; i < prevStates.length; i++) {
    if (prevStates[i].cost < prevStates[bestIdx].cost) bestIdx = i;
  }

  for (let t = slices.length - 1; t >= 0; t--) {
    const s = sliceSplits[t][bestIdx];
    const { notes } = slices[t];
    for (let i = 0; i < notes.length; i++) {
      result.set(notes[i].id, i < s ? "L" : "R");
    }
    bestIdx = backpointers[t][bestIdx];
  }

  return result;
}
