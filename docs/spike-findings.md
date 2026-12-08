# M0 spike findings (TIDAL 2.48.0, TidaLuna)

## Playback / audio
- At **Max/High/Lossless** quality TIDAL plays through `nativePlayer` (outside the renderer). Web Audio cannot reach it.
- At **High** and **Low** quality TIDAL uses `shakaPlayer`, and the track plays in a `<video>` element (MSE, `duration` ≈ `playbackContext.actualDuration`). LOSSLESS and up use `nativePlayer`.
- Changing quality doesn't swap the player mid-track. `playQueue/MOVE_TO(currentIndex)` reloads the current track with the new player. Wait for its time to reset and start moving before seeking back, or the seek gets lost.
- `createMediaElementSource(video)` works and audio keeps playing through the graph. AudioWorklet modules load from `blob:` URLs.
  - `el.captureStream()` → `createMediaStreamSource` reads real audio (peak ≈ 1.0). Not DRM-locked. **Gate: PASS at Low quality.**
  - The vocal reducer must use `createMediaElementSource(el)` to replace the output. Shaka may swap elements (two track `<video>`s exist: current and preloaded), so re-attach on track change.
- Other `<video>` on the page: `.rl-animated-art`, Radiant Lyrics' animated cover art. Ignore it.
- Active player: `PlayState.playerModule.activePlayer.name` (`"nativePlayer"` | `"shakaPlayer"`).
- Switch quality: `redux.actions["settings/SET_STREAMING_QUALITY"]({ from, to })` with `"LOW" | "HIGH" | "LOSSLESS" | "HI_RES_LOSSLESS"`. Current value is in `state.settings.quality.streaming`.
  → Karaoke mode drops to HIGH while open and restores the user's quality on exit (M3).

## Playback time
- `PlayState.currentTime`, `PlayState.playing`, `PlayState.state`, `PlayState.seek()`, `PlayState.onState()`.
- `state.playbackControls.latestCurrentTime` + `latestCurrentTimeSyncTimestamp` allow interpolation.
- In web-player mode the `<video>`'s `currentTime` is the most precise clock.

## Lyrics
- `await mediaItem.lyrics()` → `{ trackId, lyricsProvider: "MUSIXMATCH", lyrics, subtitles, isRightToLeft, ... }`.
  - `subtitles` is line-level LRC (`[mm:ss.xx] text`). No word timing.
- Radiant Lyrics (installed) calls `https://api.radiant-lyrics.org/rl-api?title=&artist=&isrc=&ai-preference=true&platform=rl`, a possible word-synced source (unverified, third party).

## Useful @luna/lib exports
`MediaItem, PlayState, redux (actions, actionTypes, intercept, store), StyleTag, Shortcut, observe, safeInterval, safeTimeout, ipcRenderer`.
MediaItem prototype: `play, isrcs, bpm, duration, replayGain, url, bestQuality, ...` plus `title()`, `lyrics()`.

## Debugging tip
Start TIDAL with `TIDAL.exe --remote-debugging-port=9222`, then attach over CDP (`http://127.0.0.1:9222/json/list`).
