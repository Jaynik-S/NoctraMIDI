<div align="center">

<img src="src/logo.svg" width="60" alt="NoctraMIDI crescent and falling notes">

# NoctraMIDI

**Edit piano MIDI as it falls. See every change against the original.**

[Open the editor](https://jaynik-s.github.io/NoctraMIDI/) · [Quick start](#quick-start) · [Controls](#review-changes-and-edit) · [Build for offline use](#build-for-offline-use)

</div>

https://github.com/user-attachments/assets/4ba2462f-eda8-4c15-ad03-cbe72c8189c8

Cleaning up a piano transcription? Follow both hands down to the 88-key keyboard, catch a wrong note, and fix it right where it falls. NoctraMIDI tracks every move, deletion, addition, and velocity tweak against the imported file so you can review or revert any edit at any time.

Everything runs locally in your browser. MIDI files never leave your device, and the offline build packs the editor, stereo piano samples, and built-in sample piece into a single HTML file.

## Quick start

1. [Launch NoctraMIDI](https://jaynik-s.github.io/NoctraMIDI/) in a modern desktop browser, then choose **Load sample** (`Nocturne in E minor.mid`) or drop a `.mid` / `.midi` file.
2. Press **Space** to follow playback, then pause. Drag a bar sideways to fix pitch, press **Delete** to remove it, or double-click an empty lane to add a note.
3. Right-click any dashed or dotted outline and confirm **Revert note to original?** (or **Restore deleted note?**) to snap it back cleanly.
4. Choose **Export MIDI** to download the edited `.mid` file with original tracks, tempo, meter, and controllers intact, or **Export HTML** to save a standalone, self-contained NoctraMIDI review file showing every change against the original in any browser. Reopen the `.mid` file to start a new comparison baseline.

> Edits live in memory. Export before closing or reloading the tab.

## Review changes and edit

![Close-up of a red dotted deletion, a green added note, and a moved note connected to its dashed original](docs/assets/changes.png)

Toggle **Changes** in the footer to show or hide the diff overlay, and step through edits with the `<` and `>` arrows beside the live counts:

- **Moved or resized** — dashed outline at the original position with a connector line; moving or resizing back clears the ghost automatically.
- **Deleted** — red dotted outline; right-click to restore.
- **Added** — bright green bar on the first visible track and channel.
- **Velocity-only** — yellow note border.

| Task | Controls |
| --- | --- |
| Find a passage | Scroll up to move forward, scrub the timeline, or press **Home** to rewind. Use **Ctrl/⌘ + scroll** to zoom. |
| Fix pitch or timing | Drag a note or pull either edge. **Snap** defaults to off to preserve rubato; enable it for `1/4` to `1/32` divisions. |
| Adjust a chord | Drag a selection box or **Shift / Ctrl / ⌘ + click** notes to move, resize, or adjust velocity together. |
| Work on one hand | Hide and mute parts in **Tracks**. Double-click an empty lane to add to the first visible track/channel. Hidden parts still export. |
| Delete or undo | **Delete** / **Backspace** removes the selection. **Ctrl/⌘ + Z** undoes and **Ctrl/⌘ + Y** redoes. |

## Listen without changing the file

Preview passages at **0.25×–2×** speed, scrub to any moment, or audition individual keys and notes while editing. Five piano voicings (**Grand Piano**, Concert Grand, Modern Piano, Intimate Upright, and Soft Felt) reshape the embedded stereo recordings with distinct attacks, filters, dynamics, and room responses.

Enable **Auto-Sustain** to make dry transcriptions ring more naturally during playback. It defaults to off, remembers your piano and pedal preferences locally, and leaves recorded CC64 pedaling, key previews, note lengths, edit history, and exported `.mid` files untouched.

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

- **Snapshot & diff tracking** — Import freezes a baseline map of the original notes. Each commit diffs current notes against it to flag `deleted`, `moved` (pitch, start, or duration), `added`, and `velocity` changes. With Snap off, dragging within 3 px of an original edge snaps back cleanly, and right-clicking any ghost or deletion restores it after confirmation.
- **Falling-notes rendering** — The Canvas maps every tick to vertical position above the A0–C8 strike line (`strike − (tick − currentTick) × scale`). Rendering, pointer hit-testing, and diff overlays share the same coordinates so bars stay locked to their keys while scrolling and zooming.
- **Playback & Auto-Sustain** — A 120 ms lookahead scheduler plays 30 embedded stereo piano recordings through Web Audio. When **Auto-Sustain** is on, it analyzes both hands together (excluding channel 10 percussion and out-of-range pitches) for chord compatibility, bass shifts, dissonance, and rests—yielding to any channel with recorded CC64 pedal-down events.
- **Metadata-preserving export** — Writing a `.mid` file merges edited key-down and key-up ticks (never pedal-extended sounding ends) back into the original tracks, channels, PPQ, tempo changes, time signatures, and retained controller events.

<details>
<summary>MIDI handling and limitations</summary>

- An isolated `CC64 = 0` reset does not block Auto-Sustain inference; any pedal-down event reserves that channel's full performance.
- Notes outside A0–C8 survive export. Overlapping notes of the same pitch on the same track and channel pair in arrival order.
- Program changes and other controllers are retained on export but do not drive the piano sampler. Export normalizes event ordering and note-off velocities.

</details>

## Build for offline use

With Node.js 22+ and npm installed (the [Pages workflow](.github/workflows/pages.yml) uses Node.js 24):

```sh
git clone https://github.com/Jaynik-S/NoctraMIDI.git
cd NoctraMIDI
npm ci
npm run build
```

Open **`dist/index.html`** directly or copy it to another machine—no server is required. On Windows, `npm start` builds and opens the file.

<details>
<summary>Development and verification</summary>

The [build script](scripts/build.js) uses esbuild to bundle the JavaScript, CSS, logo, and MP3s into the HTML template. Run the [tests](tests/) from the repository root:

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
