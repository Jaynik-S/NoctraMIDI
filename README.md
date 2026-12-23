<div align="center">

<img src="src/logo.svg" width="60" alt="NoctraMIDI crescent and falling notes">

# NoctraMIDI

**Edit piano MIDI as it falls. See every change against the original.**

[Open the editor](https://jaynik-s.github.io/NoctraMIDI/) · [Try a first edit](#try-a-first-edit) · [Build for offline use](#build-for-offline-use)

</div>

![Two piano parts falling toward the 88-key keyboard during playback, with Grand Piano and Auto-Sustain selected](docs/assets/editor.png)

Cleaning up a piano transcription? Follow both hands down to the keyboard, catch a wrong note, and drag it into place. NoctraMIDI keeps the original position visible so you can review the correction later, even after dozens of other edits.

Everything runs in your browser. MIDI files stay on your device, and the offline build packs the editor, piano recordings, and sample piece into one HTML file.

## Try a first edit

1. [Launch NoctraMIDI](https://jaynik-s.github.io/NoctraMIDI/) in a modern desktop browser. Choose **Load sample** or drop a `.mid` or `.midi` file.
2. Press **Space** to listen, then pause. Drag a bar sideways to change its pitch. A dashed outline and connector mark where it started.
3. Right-click the outline and confirm **Revert note to original**. The outline disappears and the moved count drops back down.
4. Make your own edits and choose **Export MIDI** to download a new file. Reopen it to use that version as your comparison baseline.

> Edits live in memory. Export before closing or reloading the tab.

## Review a take

![Close-up of a red dotted deletion, a green added note and a moved note connected to its dashed original](docs/assets/changes.png)

**Changes** toggles the overlay. Use the arrows beside the counts to jump between edits. Red dots mark deletions, green bars mark additions, and a yellow border marks a velocity-only edit. Right-click a deleted outline to restore it. Moving or resizing a note back to its original pitch and timing clears its ghost.

| Task | Controls |
| --- | --- |
| Find a passage | Scroll up to move forward, scrub the timeline, or press **Home** to rewind. Use **Ctrl/⌘ + scroll** to zoom. |
| Fix timing | Drag vertically or pull either edge. **Snap** defaults to off so you can preserve rubato. Enable it for divisions from 1/4 to 1/32. |
| Adjust a chord | Drag a selection box or **Shift/Ctrl/⌘ + click** individual notes. Move, resize, or change velocity together. |
| Work on one hand | Hide and mute other parts in **Tracks**. Double-click an empty lane to add to the first visible track/channel. Hidden parts still export. |
| Remove or undo | **Delete** or **Backspace** removes the selection. **Ctrl/⌘ + Z** undoes an edit and **Ctrl/⌘ + Y** redoes it. |

## Listen without changing the file

Preview passages at **0.25×–2×** speed, scrub straight to any moment, or audition single keys and notes while editing. Five presets (**Grand Piano**, Concert Grand, Modern Piano, Intimate Upright, and Soft Felt) reshape the same embedded stereo recordings with different attacks, filters, dynamics, and room responses.

Switch **Auto-Sustain** on to make dry transcriptions ring more naturally during playback. It defaults to off, remembers your pedal and piano choices locally, and leaves recorded CC64 pedaling, key previews, note lengths, edit history, and exported `.mid` files untouched.

## How it works

NoctraMIDI separates what you **edit and export** from what you **hear**, keeping every change reversible and visible against the imported file.

```mermaid
flowchart LR
  MIDI[".mid input"] --> Orig["Immutable original"]
  MIDI --> Edits["Edited notes"]
  Orig & Edits --> Diff["Diff & Canvas view"]
  Edits --> Pedal["Recorded CC64 / Auto-Sustain"]
  Pedal --> Audio["Web Audio sampler"]
  Edits --> Export[".mid export (metadata preserved)"]
```

- **Snapshot & diff tracking** — Import freezes a baseline map of the original notes. Each commit diffs current notes against it to flag `deleted`, `moved` (pitch, start, or duration), `added`, and `velocity` changes. With Snap off, dragging within 3 px of a note's original edge snaps it back; matching the original pitch and timing clears the ghost automatically, and right-clicking a red outline or ghost restores it after confirmation.
- **Falling-notes rendering** — The Canvas maps every tick to vertical position above the A0–C8 strike line (`strike − (tick − currentTick) × scale`). Rendering, pointer hit-testing, and diff overlays all share the same coordinates, so bars stay locked to their piano keys as you scroll and zoom.
- **Playback & Auto-Sustain** — A 120 ms lookahead scheduler plays the 30 embedded stereo piano recordings through Web Audio. When **Auto-Sustain** is enabled, it analyzes both hands together (excluding channel 10 percussion and out-of-range pitches) for chord compatibility, bass shifts, dissonance, and rests—yielding to any channel with a recorded CC64 pedal-down event.
- **Metadata-preserving export** — Writing a `.mid` file merges the edited key-down and key-up ticks (never pedal-extended sounding ends) back into the original tracks, channels, PPQ, tempo changes, time signatures, and retained controller events.

<details>
<summary>MIDI handling and limitations</summary>

- An isolated CC64 = 0 reset does not block Auto-Sustain inference; any pedal-down event reserves that channel's full performance.
- Notes outside A0–C8 survive export. Overlapping notes of the same pitch on the same track and channel pair in arrival order.
- Program changes and other controllers are retained on export but do not drive the piano sampler. Export normalizes event ordering and note-off velocities.

</details>

## Build for offline use

With Node.js 22+ and npm installed, run the following in a terminal. The [Pages workflow](.github/workflows/pages.yml) uses Node.js 24.

```sh
git clone https://github.com/Jaynik-S/NoctraMIDI.git
cd NoctraMIDI
npm ci
npm run build
```

Open **`dist/index.html`** directly or copy it to another computer. No server is required. On Windows, `npm start` builds and opens the file.

<details>
<summary>Development and verification</summary>

The [build script](scripts/build.js) uses esbuild to bundle the JavaScript, CSS, logo, and MP3s into the HTML template. Run the [tests](tests/) from the repository root.

```sh
npm test
npx playwright install chromium
npm run check
```

The Node tests cover MIDI round trips and pedal inference. The Chromium checks exercise editing, export, responsive layouts, a 12,000-note sequence, preset switching, a 48-note chord, and playback-only sustain.

</details>

## License

Released under the [MIT License](LICENSE).

Piano samples: [Salamander Grand Piano](https://github.com/Tonejs/audio/tree/master/salamander) by Alexander Holm ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), unchanged MP3s renamed by MIDI pitch — see [NOTICE.txt](src/piano/NOTICE.txt)).
