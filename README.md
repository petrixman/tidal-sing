# TIDAL Sing 🎤

Apple Music Sing-style karaoke for the TIDAL desktop app, built as a [TidaLuna](https://github.com/Inrixia/TidaLuna) plugin.

Turn down the vocals, follow lyrics that light up word by word, and see how well you're hitting the notes, all without leaving TIDAL.

> **Status: early development (M0).** The plugin currently contains a feasibility spike that checks how TIDAL plays audio and serves lyrics. None of the karaoke features below work yet.

## Features (planned)

| Feature | Description |
|---|---|
| **Word-by-word lyrics** | Each word fills in as it's sung. Uses real word timings when a source has them, otherwise estimates them from line timing and syllable counts. |
| **Fullscreen karaoke view** | Big current line with the next one dimmed, over a blurred, animated album-art background. Esc to exit. |
| **Vocal slider** | Turn the lead vocal down from 100% to 0% in real time (Web Audio center-channel reduction). |
| **Mic & pitch scoring** | Sing into your microphone, see your pitch next to the song's, and get a Perfect / Good / Miss rating for each line. Optional monitoring with reverb. |
| **Timing offset** | Nudge lyric sync forwards or backwards if a source is slightly off. |

### Lyrics sources
1. TIDAL's own synced lyrics
2. [LRCLIB](https://lrclib.net), including enhanced LRC word tags when available
3. Unsynced plain lyrics as a last resort

## Installation

Requires the TIDAL desktop app with [TidaLuna](https://github.com/Inrixia/TidaLuna) installed.

Store releases are not available yet. Until then, use the development setup below.

## Development

```sh
corepack enable
corepack prepare pnpm@latest --activate
pnpm install
pnpm run watch
```

`watch` builds the plugin into `dist/` and serves it on `http://localhost:3000` with hot reload.

In TIDAL, open **Luna Settings → Plugin Store → DEV** and enable **TidalSing**.

### Running the M0 spike
1. Open devtools in TIDAL (`Ctrl+Shift+I`) and play a track that has lyrics.
2. Read the `[TidalSing:spike]` logs: media elements, redux state keys and actions, and lyrics responses.
3. While music is playing, run `TidalSingSpike.tapAudio()` in the console:
   - `GATE PASS` means the audio is readable from Web Audio, so the vocal slider can be built.
   - `silent` or `no media element` means playback is native or DRM-protected, so the vocal slider is not possible.

### Project layout

```
plugins/TidalSing/
  package.json
  src/
    index.ts      plugin entry: unloads, track-change listener
    spike.ts      M0 feasibility checks (temporary)
```

Planned modules: `playback.ts` (playback clock), `lyrics/` (providers, word timing, cache), `audio/` (vocal reducer, mic, pitch worklet), `scoring.ts` and `ui/` (karaoke view, player button).

## Roadmap

- [x] **M0** Scaffold the plugin and add the feasibility spike
- [ ] **M0** Make the gate decision: can Web Audio read TIDAL's audio?
- [ ] **M1** Playback clock, TIDAL and LRCLIB lyrics, fullscreen view with line highlighting
- [ ] **M2** Word-level fill and visual polish
- [ ] **M3** Vocal reduction slider (if the gate passes)
- [ ] **M4** Mic input, pitch lane and scoring
- [ ] **M5** Settings, caching, cleanup, store release

## Known limitations

- **Vocal removal is approximate.** It cancels whatever is mixed to the center, so it also cuts centered instruments (bass, kick, snare) and leaves reverb tails. ML stem separation could come in a later version.
- **Word timings are often estimated.** Free sources rarely have real word timing.
- **Scoring is a heuristic.** It compares your pitch against the song's center channel, not the actual melody line.

## Credits

- [TidaLuna](https://github.com/Inrixia/TidaLuna) and [luna-template](https://github.com/Inrixia/luna-template) by Inrixia
- [LRCLIB](https://lrclib.net) for community lyrics
- Inspired by Apple Music Sing. This project is not affiliated with Apple or TIDAL.

## License

[AGPL-3.0](LICENSE), inherited from luna-template.
