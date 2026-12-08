# TIDAL Sing

Apple Music Sing-style karaoke for the TIDAL desktop client, as a [TidaLuna](https://github.com/Inrixia/TidaLuna) plugin.

Planned features:
- Word-by-word lyric highlighting (TIDAL lyrics, LRCLIB, estimated word timing as fallback)
- Fullscreen karaoke view
- Vocal volume slider (real-time Web Audio center-channel reduction)
- Microphone input with live pitch display and scoring

**Status:** M0, a feasibility spike that logs how TIDAL plays audio and exposes lyrics.

## Development

```sh
corepack enable
corepack prepare pnpm@latest --activate
pnpm install
pnpm run watch
```

In TIDAL (with TidaLuna installed): **Luna Settings → Plugin Store → DEV**, then enable TidalSing.

### Running the spike
1. Open devtools in TIDAL (Ctrl+Shift+I) and play a track that has lyrics.
2. Read the `[TidalSing:spike]` logs: media elements, redux keys and actions, lyrics responses.
3. Run `TidalSingSpike.tapAudio()` while music plays. `GATE PASS` means vocal reduction is possible.

## Known limitations
- Web Audio vocal removal is rough: it cuts anything mixed to the center, not only vocals.
- Word timings are estimated when a source only has line timing.
- Pitch scoring compares against the song's center channel, not the true melody.

## License
AGPL-3.0, inherited from [luna-template](https://github.com/Inrixia/luna-template).
