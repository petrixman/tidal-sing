# TIDAL Sing 🎤

Apple Music Sing-style karaoke for the TIDAL desktop app, built as a [TidaLuna](https://github.com/Inrixia/TidaLuna) plugin.

Turn down the vocals, follow lyrics that light up word by word, and see how well you're hitting the notes, all without leaving TIDAL.

> **Status: M4 done.** Synced word-by-word lyrics, a real-time vocal slider, pitch scoring and recording all work. Polish and a store release are next.

## Features

| Feature | Status | Description |
|---|---|---|
| **Fullscreen karaoke view** | ✅ | Big active line, dimmed past and upcoming lines, blurred and drifting album-art background. Click a line to jump to it. |
| **Word-by-word lyrics** | ✅ | Each word fills in as it's sung. Uses real word timings when a source has them, otherwise estimates them from line timing and syllable counts. |
| **Timing offset** | ✅ | Nudge sync with the − / + buttons or `[` / `]`, saved across sessions. |
| **AI vocal separation** | ✅ | A local helper splits each song into vocals and instrumental with an MDX-Net model (the kind Ultimate Vocal Remover uses), from TIDAL's lossless source. Karaoke then plays those tracks in sync with TIDAL: a clean beat, and a Vocals slider that sets the real vocal track's volume. Results are cached, and the next song in your queue is prepared in the background. See [AI separation setup](#ai-separation-setup). |
| **Vocal slider** | ✅ | Works without the helper too: a spectral center-channel remover cuts what's identical in both speakers. Rougher, but instant. It also covers a song while the AI is still processing it. While karaoke is open TIDAL streams at HIGH (320 kbps) through its web player, and your quality is restored when you close it. See [docs/spike-findings.md](docs/spike-findings.md). |
| **Mic & pitch scoring** | ✅ | Sing into your microphone and see your pitch next to the original vocal in a scrolling pitch lane. Each line gets a Perfect / Great / Good / Miss rating, and you get a score and grade (S–D) at the end of the song. Rapped parts are scored on delivery, since they have no melody to match. |
| **Record & export** | ✅ | Record yourself over the song and save the take as WAV or WebM. The recording is the song as you heard it (vocals reduced) plus your mic, lined up for latency. |

## Usage

- Click the **microphone button** next to the play-queue button in the player bar, or press **Ctrl+Shift+K**.
- Drag the **Vocals** slider (bottom left) to set how much of the singer you hear. 0% removes as much as possible.
- **🎤 Sing** turns on the mic and scoring. Headphones recommended, or the mic picks up the song.
- **● Rec** records you over the song (and turns the mic on). Click again to stop, then preview, save as WAV or WebM, or discard. Changing songs stops the recording.
- **Esc** closes the view. **`[`** / **`]`** shift the lyrics 100 ms later / earlier.
- Settings (Luna Settings → TidalSing): sync offset, LRCLIB fallback, word-by-word highlight, hear yourself (mic monitor). The vocal level is remembered between sessions.

### Lyrics sources
1. TIDAL's own synced lyrics (line-timed)
2. [LRCLIB](https://lrclib.net), including enhanced LRC word tags when available
3. Unsynced plain lyrics (TIDAL, then LRCLIB) as a last resort

## AI separation setup

The AI helper is optional but strongly recommended. It runs on your machine. Nothing is uploaded.

1. Install [Python](https://www.python.org/downloads/) 3.10 or newer.
2. In the `helper` folder, run `install.ps1` (about 1.2 GB: the model runtime and PyTorch, CPU-only):
   ```powershell
   powershell -ExecutionPolicy Bypass -File helper\install.ps1
   ```
3. In TIDAL: **Luna Settings → TidalSing → Helper folder**, paste the full path of the `helper` folder.

The plugin starts the helper when karaoke needs it, and the helper exits after 10 idle minutes. The first time, it downloads the model (about 60 MB). On an 8-core desktop CPU a new song takes roughly a third to half of its length to process. Until it's done the basic remover is used, and the **AI** chip next to the slider shows progress. Separated songs are kept in `%LOCALAPPDATA%\tidal-sing\stems` (the newest 150).

You can also run the helper yourself (`helper\.venv\Scripts\python helper	idal_sing_helper.py`) or test it on a file with `--separate song.flac`.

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
      centerWorklet.ts  STFT center-channel remover (AudioWorklet), also outputs the isolated vocal
      mic.ts            raw microphone input and monitor
      pitch.ts          YIN pitch detection, cents math
      recorder.ts       song + mic recording, WAV encoding, saving
      stemPlayer.ts     plays AI stems in sync with TIDAL
    stems/
      client.ts         talks to the helper, downloads lossless sources
      controller.ts     fetches stems per track, prefetches the next one
      helperProcess.native.ts  starts the helper (runs in TIDAL's main process)
    scoring.ts          per-line ratings, total score and grade
    lyrics/
      lrc.ts            LRC / enhanced LRC parser
      wordTiming.ts     syllable-weighted word timing estimation
      providers.ts      TIDAL → LRCLIB provider chain with cache
      activeLine.ts     active line lookup and word progress
    ui/
      KaraokeView.ts    fullscreen overlay and render loop
      SingPanel.ts      mic, pitch lane, score, recording UI
      entry.ts          microphone button in the player bar
      styles.ts         CSS
  test/                 unit tests (node:test via tsx)
helper/
  tidal_sing_helper.py  local separation server (audio-separator, MDX-Net)
  install.ps1           creates helper/.venv
docs/spike-findings.md  how TIDAL plays audio and serves lyrics
```


## Roadmap

- [x] **M0** Scaffold the plugin and run the feasibility spike (web audio readable at HIGH and LOW quality)
- [x] **M1** Playback clock, TIDAL and LRCLIB lyrics, fullscreen view with line highlighting
- [x] **M2** Word-level fill and visual polish (first pass)
- [x] **M3** Vocal reduction slider (switches TIDAL to HIGH quality while active)
- [x] **M4** Mic input, pitch lane, scoring, recording and export
- [ ] **M5** Settings, caching, cleanup, store release

## Known limitations

- **The basic remover is approximate.** Without the AI helper, vocal removal cancels what is mixed dead center, so backing vocals, stereo doubles and vocal reverb remain and centered instruments get quieter. The AI helper fixes this.
- **AI separation needs a head start.** A new song takes about a third to half of its length to process on a CPU. It's ready instantly the next time, and queued songs are prepared ahead.
- **Karaoke plays at HIGH quality.** Lossless and Max use TIDAL's native player, which Web Audio can't reach. Switching quality reloads the track, so there's a short gap when you open or close the view.
- **Word timings are often estimated.** Free sources rarely have real word timing.
- **Scoring is a heuristic.** It compares your pitch against the song's isolated center channel, not a real melody track, so centered instruments can confuse it. Octaves don't count against you.

## Credits

- [TidaLuna](https://github.com/Inrixia/TidaLuna) and [luna-template](https://github.com/Inrixia/luna-template) by Inrixia
- [LRCLIB](https://lrclib.net) for community lyrics
- Inspired by Apple Music Sing. This project is not affiliated with Apple or TIDAL.

## License

[AGPL-3.0](LICENSE), inherited from luna-template.
