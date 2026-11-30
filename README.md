# DubDojo

A free dubbing game in the browser: pick a scene, record each line with your own voice, get a sync score and a belt, and download your dub.

**How it plays**
1. **Home** – hit *Play now* (straight into an easy anime-style scene) or pick one of 15 starter packs (open-licensed films from Wikimedia Commons).
2. **Pack intro** – watch the scene, choose to dub every role or one character (the others keep the original voice, or an AI voice).
3. **Booth** – one line at a time: *Replay* hears the original, *Record* counts 3-2-1 and plays the scene with the original voice muted while you speak (no headphones needed), then you get a score and your waveform against the line window. Keys: R record, Space play, O original, Enter next.
4. **Results** – total score and belt (White → Black), your dub plays inline, redo any line, download the video (with credits) or share it.
5. **Make a pack** – the editor: load a video file, link or YouTube clip, import subtitles or auto-script with Whisper, set characters, AI voices and a clip range, export/import `.dubpack.zip`, then *Play this pack*.

**Story mode** is also included: write branching stories, voice every line yourself, then play them.

It runs entirely in the browser. There's no backend, no accounts and no build step, and it costs nothing to host.

## Run locally
```
cd choicer-voicer && python3 -m http.server 8000   # then open http://localhost:8000
```
The microphone only works over `https://` or on `localhost`. Opening the file directly (`file://`) won't work.

## Import voice and dub packs

Use **Packs → Import pack** for an archive, or **Import folder** for extracted files. Files are detected by their structure and content; renaming is not required. An archive with several packs offers a pack selector.

| Input | Supported variants |
| --- | --- |
| Archives | ZIP (including ZIP64 and alternate compression through libarchive), 7Z, RAR 4/5, TAR, TAR.GZ/TGZ, TAR.BZ2, TAR.XZ; extracted folders |
| Choicer scripts | INI, CFG, TXT, or equivalent JSON fields; pack info is optional for plain voice packs |
| Config values | Multiline/escaped Unicode strings, leading-zero numbers, comments, trailing commas, Godot typed arrays, seconds or timecodes |
| Captions and roles | Plain TXT caption overrides, optional captions/roles, explicit character tags, repeated timestamps, overlapping dialogue |
| Layouts | Nested folders, relative asset references, Windows separators, case-insensitive matching, extensionless image references, icon/filler image fallbacks |
| Audio | MP3, OGG/OGA, WAV/WAVE, Opus, M4A, AAC, FLAC, AIFF/AIF, WMA |
| Video | OGV, MP4/M4V, WebM, MKV, MOV, AVI, MPEG/MPG, TS/M2TS, WMV, FLV, subject to the included FFmpeg decoder |
| Images | PNG, JPG/JPEG, WebP, GIF, BMP, AVIF; unsupported/corrupt optional images use a background |
| Other bundles | Native DubDojo packs (including wrapped folders), or video with SRT/VTT/ASS/SSA subtitles (a selector handles multiple scripts/languages) |

Timed dub packs preserve the exact supplied timeline. Voice-only packs become a **Voice practice** scene with their original audio and pictures, ready for recording in the same booth. If a video pack has untimed clips, all clips become voice practice and the importer explains why; it does not guess video synchronization or silently discard the clips. Multiple character tags without per-occurrence assignment are kept as a combined role.

The importer converts reference video/dialogue to H.264/AAC MP4 (up to 960 pixels wide), and music/effects to a separate AAC backing track that keeps playing while you record. The first conversion downloads about 31 MB of FFmpeg WASM. Archives and media are processed on the device. Original clips remain reference audio, not scored recordings. Native `.dubpack.zip` exports preserve the video, script, cover and backing track.

Game-specific player/studio/host artwork and 3D models without playable voice material are not dubbing scenes. Missing mandatory audio, ambiguous videos, invalid timings and encrypted archives get specific explanations. Password-protected archives can be extracted separately and imported as a folder. Packs are limited to 2,000 dialogue entries per import to keep browser processing manageable; damaged files and codecs absent from FFmpeg cannot be made playable by changing their extension.

Format references: the [official voice-pack guide](https://thechoicervoicer.neocities.org/v2/content_guide/voice_packs), [official dub-pack guide](https://thechoicervoicer.neocities.org/v2/content_guide/dub_packs), and [Content Manager's documented real-world variations](https://github.com/jojozagjos/Choicer-Voicer-Content-Manager/blob/main/docs/PACK_FORMATS.md).

Run parser/archive checks with `node --test tests/*.test.cjs`. For the optional real-codec checks, install native `ffmpeg`/`ffprobe`, place the pinned `@ffmpeg/core` 0.12.10 UMD JS/WASM files in a local directory, and run `DUBDOJO_FFMPEG_CORE_DIR=/path/to/core node --test tests/*.test.cjs`.

## Voice engines
- **Browser robot voice:** the browser's built-in speech. It's instant and needs no download, but the voices differ from device to device.
- **Kokoro-82M** via `kokoro-js`: 28 English voices, Apache-2.0. About 92 MB, downloaded once when you first use it.
- **Piper** via `onnxruntime-web`: the official `rhasspy/piper-voices` catalog has 183 models covering 2,719 speakers in 58 languages. Each voice has its own license (check its MODEL_CARD). `lessac` and `ryan` are **non-commercial**.
- **Custom Piper models:** load any Piper `.onnx` model together with its `.onnx.json` config. The files stay in your browser.
- **Whisper** (transformers.js): writes the script automatically and translates lines.

## Content policy
- Bring your own clips, for personal use. DubDojo doesn't bundle any copyrighted media.
- The starter packs use open-licensed films only (CC BY / CC BY-SA, see [CREDITS.md](CREDITS.md)); the video streams from Wikimedia Commons.
- Only share a dub pack publicly if you have the rights to everything in it: the clip, the voices and the script.
- Don't clone a real person's voice without their consent.

## License
The phonemizers used by both Piper and Kokoro are built on eSpeak NG, which is GPL-3.0. For that reason, DubDojo's source is released under **GPL-3.0** (see [LICENSE](LICENSE)). Third-party licenses are listed in [CREDITS.md](CREDITS.md).

## Free hosting plan
- **Site:** Cloudflare Pages, connected to the GitHub repo. Static bandwidth is unlimited.
- **Pack hub:** a GitHub repo with a `packs/` folder and a `catalog.json`. People submit packs by pull request, and large files go in GitHub Releases.
- **Optional:** mirror the app on itch.io as an HTML5 game.

## Storage
Stories and settings are saved in `localStorage`, and recordings in IndexedDB (`dubdojo`). Export your packs to back them up: Safari can delete site data after 7 days without a visit.

## Roadmap
1. A community pack catalog
2. Multiplayer co-op dubbing
3. Better scoring (pitch and emotion, not only timing)
4. Mobile polish

Optional browser archive checks use `DUBDOJO_PLAYWRIGHT_MODULE=/path/to/playwright-core DUBDOJO_CHROMIUM=/path/to/chrome node --test tests/archive-browser.test.cjs`. They run locally against small licensed archive fixtures.
