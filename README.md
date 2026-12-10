<p align="center">
  <img src="docs/icon.svg" alt="TIDAL Sing icon" width="112">
</p>

<h1 align="center">TIDAL Sing</h1>

<p align="center">
  Apple Music Sing-style karaoke for the TIDAL desktop app.
</p>

<p align="center">
  <img alt="Windows 10 and 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4?logo=windows&logoColor=white">
  <img alt="TidaLuna plugin" src="https://img.shields.io/badge/TidaLuna-plugin-000000?logo=tidal&logoColor=white">
  <img alt="Python 3.10+" src="https://img.shields.io/badge/Python-3.10%2B-3776AB?logo=python&logoColor=white">
  <a href="LICENSE">
    <img alt="AGPL-3.0 License" src="https://img.shields.io/badge/License-AGPL--3.0-blue.svg">
  </a>
</p>

TIDAL Sing is a [TidaLuna](https://github.com/Inrixia/TidaLuna) plugin that turns any song in TIDAL into karaoke. Turn the vocals down, follow lyrics that light up word by word, and see how well you hit the notes, without leaving TIDAL.

An optional local AI helper separates each song into vocals and instrumental, so the beat stays clean when the vocals are off. It runs on your own machine and uses your GPU if you have one.

## Install

1. Install [TidaLuna](https://github.com/Inrixia/TidaLuna) into the TIDAL desktop app.
2. In TIDAL, open **Luna Settings → Plugin Store**, and add this store URL:

   ```text
   https://github.com/petrixman/tidal-sing/releases/download/latest/store.json
   ```

3. Install **TidalSing** from the store.
4. Optional, recommended: set up the [AI helper](#ai-vocal-separation).

Luna offers new versions from the store as they are released.

## Features

* Fullscreen karaoke view with a big active line, dimmed past and upcoming lines, and a drifting album-art background.
* Word-by-word lyrics. Real word timings when a source has them, otherwise estimated from line timing and syllable counts.
* Seek bar with elapsed and total time. Click any lyric line to jump to it.
* Vocals slider from 0% (removed) to 100% (original mix).
* AI vocal separation through a local helper, with a fast and a high-quality model, GPU acceleration, caching, and the next song in the queue prepared ahead.
* Instant built-in vocal remover that works without the helper and covers a song while the AI is still processing it.
* Mic input with a live pitch lane, per-line ratings (Perfect / Great / Good / Miss), and a score and grade (S–D) at the end of each song. Rapped parts are scored on delivery.
* Recording of you over the instrumental, exported as WAV or WebM, lined up for latency. The original vocals are always left out, whatever you hear while singing.
* Lyrics sync offset, adjustable while you sing and saved between sessions.

## Requirements

* Windows 10 or Windows 11
* The TIDAL desktop application with [TidaLuna](https://github.com/Inrixia/TidaLuna)
* A microphone, for scoring and recording (headphones recommended)
* For the AI helper: [Python](https://www.python.org/downloads/) 3.10 or newer and about 2 GB of disk space

## Usage

Click the **microphone button** next to the play-queue button in the player bar, or press **Ctrl+Shift+K**.

The karaoke view lets you:

* Drag the **Vocals** slider to set how much of the singer you hear.
* Drag the **seek bar** to jump anywhere in the song.
* Press **🎤 Sing** to turn on the mic and scoring.
* Press **● Rec** to record yourself. Press it again to stop, then preview, save as WAV or WebM, or discard.
* Use **−** / **+** or **`[`** / **`]`** to shift the lyrics 100 ms later or earlier.
* Press **Esc** to close the view.

The **AI** chip next to the slider shows the separation. *AI vocals* means the fast model is playing and *AI vocals · HQ* the high-quality one. While a version is being made, the chip shows its progress, and the new version swaps in by itself.

Settings are in **Luna Settings → TidalSing**: sync offset, LRCLIB fallback, word-by-word highlight, hearing yourself through your headphones, AI separation, AI quality, and the helper folder.

## AI vocal separation

The helper is optional but makes the biggest difference. It splits each song from TIDAL's lossless source with the models [Ultimate Vocal Remover](https://github.com/Anjok07/ultimatevocalremovergui) uses, through [audio-separator](https://github.com/nomadkaraoke/python-audio-separator).

1. Install [Python](https://www.python.org/downloads/) 3.10 or newer.
2. Download [tidal-sing-helper.zip](https://github.com/petrixman/tidal-sing/releases/download/latest/tidal-sing-helper.zip), unzip it to a folder you'll keep, and run the installer from that folder:

   ```powershell
   powershell -ExecutionPolicy Bypass -File install.ps1
   ```

   It detects your GPU and installs the matching runtime. Add `-Device cuda`, `-Device directml` or `-Device cpu` to choose one yourself.
3. In TIDAL, open **Luna Settings → TidalSing → Helper folder** and paste the full path of that folder.

The plugin starts the helper when karaoke needs it, and the helper exits after 10 idle minutes. Models download on first use.

| Quality | Model | NVIDIA GPU | CPU (8-core desktop) |
|---|---|---|---|
| Fast | MDX-Net Inst HQ 5 | a few seconds | about a third of the song's length |
| Best | BS-Roformer (viperx 1297) | a few seconds | about 5× the song's length |

**Auto** (the default) uses Best on an NVIDIA GPU and Fast otherwise. If you choose Best on a CPU, the fast version plays first and Best replaces it when it's ready. Songs further down your queue are prepared ahead. AMD and Intel GPUs can run the fast model through DirectML. On first start the helper times DirectML against your CPU and keeps the faster one, since integrated GPUs are often slower. The Best model needs CUDA for GPU speed.

Separated songs are kept in `%LOCALAPPDATA%\tidal-sing\stems` (the newest 150).

## How it works

TIDAL plays lossless audio through a native player that web code can't reach. While karaoke is open, the plugin switches TIDAL to HIGH (320 kbps), which plays through a `<video>` element, and routes it through Web Audio. Your quality setting is restored when you close the view. See [docs/spike-findings.md](docs/spike-findings.md).

* **Built-in remover:** a spectral filter (STFT AudioWorklet) that cancels what is identical in both speakers, between 120 Hz and 14 kHz.
* **AI stems:** the plugin saves the lossless track to the helper's cache and queues it. When the stems are ready, it plays them in sync with TIDAL's clock (within a few milliseconds), and TIDAL's own audio is muted. TIDAL's volume, pause and seeking still apply.
* **Lyrics:** TIDAL's synced lyrics first, then [LRCLIB](https://lrclib.net) (including enhanced LRC word tags), then unsynced plain lyrics.
* **Scoring:** YIN pitch detection on your mic, compared with the isolated vocal in cents, ignoring octave differences.

## Troubleshooting

### The AI chip says "AI unavailable"

Hover over the chip to see the reason. Usually the helper folder is not set, or `install.ps1` has not been run. Check the folder in **Luna Settings → TidalSing → Helper folder**.

### The AI takes a long time

A song is processed once and is instant afterwards. On a CPU, keep the quality at Auto or Fast. The built-in remover plays in the meantime.

### There's a short gap when opening or closing karaoke

Switching between HIGH and your usual quality reloads the track. TIDAL Sing returns to the same position.

### Lyrics are early or late

Use **−** / **+** in the karaoke view. The offset is saved.

To see what the helper is doing, run it yourself in a terminal from the helper folder:

```powershell
.venv\Scripts\python tidal_sing_helper.py -v
```

## Development

```powershell
git clone https://github.com/petrixman/tidal-sing.git
cd tidal-sing

corepack enable
pnpm install
pnpm run watch
```

`watch` builds the plugin into `dist/` and serves it on `http://localhost:3000` with hot reload. If `pnpm` is only available through corepack, run `corepack pnpm run build --watch` and `corepack pnpm run serve` separately.

In TIDAL, open **Luna Settings → Plugin Store → DEV** and enable **TidalSing**.

### Tests

```powershell
pnpm test
helper\.venv\Scripts\python helper\tidal_sing_helper.py --separate song.flac --quality best
```

### Debugging

Start TIDAL with `TIDAL.exe --remote-debugging-port=9222` and inspect it from `chrome://inspect` or any CDP client. `Ctrl+Shift+I` or `F12` also opens DevTools when TidaLuna is loaded.

### Project layout

```text
plugins/TidalSing/src/
  index.ts              entry: styles, player-bar button, hotkey, track changes
  Settings.tsx          Luna settings page
  storage.ts            persisted settings
  playback.ts           playback clock
  audio/                web player switch, vocal remover, stem player, mic, pitch, recorder
  stems/                helper client, per-track stem loading, helper process (native)
  lyrics/               LRC parser, word timing, provider chain, active line
  ui/                   karaoke view, sing panel, player-bar button, CSS
  scoring.ts            line ratings, score and grade
plugins/TidalSing/test/ unit tests (node:test via tsx)
helper/
  tidal_sing_helper.py  local separation server
  install.ps1           creates helper/.venv for your GPU
docs/spike-findings.md  how TIDAL plays audio and serves lyrics
```

## Known limitations

* The built-in remover is approximate. Backing vocals, stereo doubles and vocal reverb remain, and centered instruments get quieter. The AI helper fixes this.
* Karaoke plays at HIGH (320 kbps), because Lossless and Max use TIDAL's native player.
* Word timings are often estimated. Free sources rarely have real word timing.
* Scoring compares you against the separated vocal, not a melody track, so it's a guide rather than a judge.

## Privacy

Everything runs on your computer. The helper only listens on `127.0.0.1` and only answers TIDAL's pages. Songs and stems stay in your local cache. Lyrics are fetched from TIDAL and, if enabled, LRCLIB. Recordings are saved only where you choose.

## Contributing

Bug reports, feature suggestions and pull requests are welcome through the repository's issue tracker.

When reporting a problem, include:

* Your Windows version.
* Your TIDAL desktop app and TidaLuna versions.
* The text of the AI chip's tooltip, if the problem is about separation.
* The helper's output from `tidal_sing_helper.py -v`, if relevant.

## Credits

* [TidaLuna](https://github.com/Inrixia/TidaLuna) and [luna-template](https://github.com/Inrixia/luna-template) by Inrixia
* [audio-separator](https://github.com/nomadkaraoke/python-audio-separator) and the [Ultimate Vocal Remover](https://github.com/Anjok07/ultimatevocalremovergui) model authors
* [LRCLIB](https://lrclib.net) for community lyrics

## License

TIDAL Sing is available under the [AGPL-3.0 License](LICENSE), inherited from luna-template.

TIDAL Sing is an independent project and is not affiliated with or endorsed by TIDAL or Apple.
