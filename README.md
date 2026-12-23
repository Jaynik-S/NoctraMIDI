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

Slow a tricky run to **0.25×**, or audition individual keys and notes. **Grand Piano** is the default. Concert Grand, Modern Piano, Intimate Upright, and Soft Felt shape the same stereo recordings with different attacks, filters, dynamics, and room responses.

For dry transcriptions, switch **Auto-Sustain** on during playback. It considers both hands, holds compatible harmonies, and looks for bass changes, clashes, and rests where the pedal should lift. Compare by ear on fast or deliberately detached passages. It starts off, and the browser remembers your pedal and piano preferences when local storage is available.

**Auto-Sustain affects timeline playback only.** It leaves key previews, note lengths, edit history, and exported MIDI untouched.

## How it works

When you move a note, the [editor](src/app.js) compares its new pitch and ticks with an immutable original. The [Canvas renderer](src/view.js) draws both positions against the same A0–C8 keyboard. Two paths then use the edited notes.

- **Playback** converts ticks through the tempo map. The [pedal resolver](src/pedal.js) calculates a separate sounding end for each note, and the [Web Audio sampler](src/audio.js) schedules the recording and release.
- **Export** uses the edited key-down and key-up ticks. The [MIDI writer](src/midi.js) merges them with the source tracks, channels, timing, tempo changes, time signatures, and retained controller events.

<details>
<summary>MIDI handling and limitations</summary>

- [Pedal inference](src/auto-sustain.js) respects the entire performance on any channel with a recorded CC64 pedal-down event. An isolated pedal-off reset allows inference. General MIDI percussion on channel 10 and pitches outside A0–C8 are excluded from inference.
- Notes outside the keyboard range survive export. Overlapping notes of the same pitch on the same track and channel pair in arrival order.
- Program changes and other controllers are retained but do not drive the piano sampler. Export normalizes event ordering and note-off velocities.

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

## License and credits

This repository has no root license for the application code. The `private` flag in [package.json](package.json) prevents npm publication.

- **Piano recordings** · [Salamander Grand Piano](https://github.com/Tonejs/audio/tree/master/salamander) by Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The 30 stereo Yamaha C5 MP3s are renamed by MIDI pitch and embedded unchanged. The sampler models velocity from one recorded layer. See the [sample notice](src/piano/NOTICE.txt).
- **Icons and MIDI I/O** · [Lucide](https://lucide.dev/) and [midi-file](https://github.com/carter-thaxton/midi-file). Their license notices are included in the standalone build.
