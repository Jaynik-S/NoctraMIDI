# NoctraMIDI

[Launch NoctraMIDI](https://jaynik-s.github.io/NoctraMIDI/) · [Source](https://github.com/Jaynik-S/NoctraMIDI)

Open **dist/index.html** in a modern desktop browser. This single file includes the editor, piano synth, icons and sample. You can copy it anywhere and use it offline. Edits live in memory until you export a MIDI file.

## Editing

- Drop a MIDI file or choose **Load sample**. Press Space to play. Scroll up to move forward, Ctrl/Cmd + scroll to zoom, and Home to rewind.
- Double-click empty space to add a note on the first visible track/channel. Use **Tracks** to hide and mute other parts. Hidden parts still export.
- Drag notes to move and drag either edge to resize. Drag a box or Shift/Ctrl/Cmd-click to select a group. Adjust velocity in the selection bar. Delete or Backspace removes the selection.
- Snap starts off. Enable it to align the dragged edge or note start to the chosen division. Group edits preserve relative offsets.
- **Changes** shows red dotted deletions, dashed originals, green additions and yellow outlines for velocity-only edits. The arrows visit changes. Right-click an original outline to restore the note. Ctrl/Cmd + Z and Ctrl/Cmd + Y undo and redo.
- Export writes a new file. Reopen that file to use it as the new comparison baseline.

## Piano sounds

Choose Grand Piano (default), Concert Grand, Modern Piano, Intimate Upright or Soft Felt in the transport. The selection is saved locally when browser storage is available. Playback and key previews use the same sound. Held notes finish in their original voice when you change presets.

All five sounds use the same 30 stereo Yamaha C5 recordings from [Salamander Grand Piano](https://github.com/Tonejs/audio/tree/master/salamander) by Alexander Holm, licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The original MP3s are renamed by MIDI pitch and embedded in the offline build. The engine varies attack, filtering, stereo placement, EQ, release and room response. It models velocity using dynamics and timbre from a single recorded layer.

## Auto-Sustain

Turn on **Auto-Sustain** beside the piano picker to hear suggested pedaling on dry MIDI. It starts off and remembers your preference locally. Switch it during playback to compare at the same position.

The editor analyzes both hands together after loading or committing an edit. It keeps recorded CC64 on each channel that contains a pedal-down event, including the passages where the player chose to lift. A pedal-off reset alone allows inference. General MIDI percussion (channel 10) and pitches outside A0–C8 are excluded from inference.

Suggested pedaling only affects timeline audio. Key previews, note bars, edit history and exported MIDI stay unchanged. The algorithm estimates intent from the notes, so check fast or deliberately detached passages by ear.

## Development

Use Node.js 22+ and npm. Run `npm ci`, then `npm run build` to create the offline file. On Windows, `npm start` builds and opens it. The HTML template, styles, logo and JavaScript modules live in `src/`. The bundler lives in `scripts/` and verification lives in `tests/`.

Run `npm test` for MIDI tests. Run `npx playwright install chromium` once, then `npm run check` for the editor workflow, a 12,000-note frame-rate sample, preset persistence, preview and playback signal checks, and a 48-note chord test.

The editor uses Canvas and Web Audio. Playback honors sustain pedal (CC64) by channel. Other controllers and program events are retained on export without changing the piano sound. Notes outside A0–C8 are retained outside the editable keyboard. Overlapping notes of the same pitch on one channel are paired in arrival order. Export normalizes event ordering and note-off velocities.
