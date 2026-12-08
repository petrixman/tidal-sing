# TIDAL Sing 🎤

Apple Music Sing-style karaoke for the TIDAL desktop app, built as a [TidaLuna](https://github.com/Inrixia/TidaLuna) plugin.

Turn down the vocals, follow lyrics that light up word by word, and see how well you're hitting the notes, all without leaving TIDAL.

> **Status: M3 done.** Synced word-by-word lyrics in a fullscreen view, plus a real-time vocal slider. Mic scoring is next.

## Features

| Feature | Status | Description |
|---|---|---|
| **Fullscreen karaoke view** | ✅ | Big active line, dimmed past and upcoming lines, blurred and drifting album-art background. Click a line to jump to it. |
| **Word-by-word lyrics** | ✅ | Each word fills in as it's sung. Uses real word timings when a source has them, otherwise estimates them from line timing and syllable counts. |
| **Timing offset** | ✅ | Nudge sync with the − / + buttons or `[` / `]`, saved across sessions. |
| **Vocal slider** | ✅ | Turn the lead vocal down in real time. A spectral center-channel remover cuts only what's identical in both speakers, so the beat and stereo instruments stay intact. While karaoke is open TIDAL streams at HIGH (320 kbps) through its web player, and your quality is restored when you close it. See [docs/spike-findings.md](docs/spike-findings.md). |
| **Mic & pitch scoring** | Planned | Sing into your microphone, see your pitch next to the song's, and get a Perfect / Good / Miss rating for each line. |

## Usage

- Click the **microphone button** next to the play-queue button in the player bar, or press **Ctrl+Shift+K**.
- Drag the **Vocals** slider (bottom left) to set how much of the singer you hear. 0% removes as much as possible.
- **Esc** closes the view. **`[`** / **`]`** shift the lyrics 100 ms later / earlier.
- Settings (Luna Settings → TidalSing): sync offset, LRCLIB fallback, word-by-word highlight. The vocal level is remembered between sessions.

### Lyrics sources
1. TIDAL's own synced lyrics (line-timed)
2. [LRCLIB](https://lrclib.net), including enhanced LRC word tags when available
3. Unsynced plain lyrics (TIDAL, then LRCLIB) as a last resort

## Installation

Requires the TIDAL desktop app with [TidaLuna](https://github.com/Inrixia/TidaLuna) installed.

Store releases are not available yet. Until then, use the development setup below.

## Development

```sh
corepack enable
corepack prepare pnpm@latest --activate
pnpm install
pnpm run watch
pnpm test
```

`watch` builds the plugin into `dist/` and serves it on `http://localhost:3000` with hot reload. If `pnpm` is only available through corepack, run the two halves separately: `corepack pnpm run build --watch` and `corepack pnpm run serve`.

In TIDAL, open **Luna Settings → Plugin Store → DEV** and enable **TidalSing**.

### Debugging
TIDAL can be started with `TIDAL.exe --remote-debugging-port=9222` and inspected from `chrome://inspect` or any CDP client. `Ctrl+Shift+I` / `F12` also open devtools when TidaLuna is loaded.

### Project layout

```
plugins/TidalSing/
  src/
    index.ts            entry: styles, player-bar button, hotkey, track changes
    Settings.tsx        Luna settings page
    storage.ts          persisted settings
    playback.ts         smoothed playback clock
    audio/
      quality.ts        switch to the web player (HIGH) and restore quality
      vocalReducer.ts   routes TIDAL's <video> through Web Audio
      centerWorklet.ts  STFT center-channel remover (AudioWorklet)
    lyrics/
      lrc.ts            LRC / enhanced LRC parser
      wordTiming.ts     syllable-weighted word timing estimation
      providers.ts      TIDAL → LRCLIB provider chain with cache
      activeLine.ts     active line lookup and word progress
    ui/
      KaraokeView.ts    fullscreen overlay and render loop
      entry.ts          microphone button in the player bar
      styles.ts         CSS
  test/                 unit tests (node:test via tsx)
docs/spike-findings.md  how TIDAL plays audio and serves lyrics
```

Planned: `audio/mic.ts`, a pitch worklet and `scoring.ts`.

## Roadmap

- [x] **M0** Scaffold the plugin and run the feasibility spike (web audio readable at HIGH and LOW quality)
- [x] **M1** Playback clock, TIDAL and LRCLIB lyrics, fullscreen view with line highlighting
- [x] **M2** Word-level fill and visual polish (first pass)
- [x] **M3** Vocal reduction slider (switches TIDAL to HIGH quality while active)
- [ ] **M4** Mic input, pitch lane and scoring
- [ ] **M5** Settings, caching, cleanup, store release

## Known limitations

- **Vocal removal is approximate.** It removes what is mixed dead center in the vocal range, so backing vocals, stereo doubles and vocal reverb remain, and centered instruments in that range get quieter too. ML stem separation could come in a later version.
- **Karaoke plays at HIGH quality.** Lossless and Max use TIDAL's native player, which Web Audio can't reach. Switching quality reloads the track, so there's a short gap when you open or close the view.
- **Word timings are often estimated.** Free sources rarely have real word timing.
- **Scoring is a heuristic.** It compares your pitch against the song's center channel, not the actual melody line.

## Credits

- [TidaLuna](https://github.com/Inrixia/TidaLuna) and [luna-template](https://github.com/Inrixia/luna-template) by Inrixia
- [LRCLIB](https://lrclib.net) for community lyrics
- Inspired by Apple Music Sing. This project is not affiliated with Apple or TIDAL.

## License

[AGPL-3.0](LICENSE), inherited from luna-template.
