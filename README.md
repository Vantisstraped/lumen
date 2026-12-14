# Lumen

A free desktop video editor for Windows. No account, no watermark, every feature free.

## Download

Get **Lumen-Setup-x.y.z.exe** from the [Releases](../../releases/latest) page and run it. After that, Lumen updates itself: new versions download in the background and install when you restart.
Windows may say "Windows protected your PC" because the installer isn't code-signed: click **More info → Run anyway**.

## Features

- Timeline with Main, Overlay, Text, Captions, Audio, Music and Voiceover tracks
- Split, trim, ripple delete, close gaps, copy/paste, freeze frame, speed, markers
- Extract audio from a video clip onto its own track
- Keyframe animation (position, scale, rotation, opacity, volume)
- Masks, green screen (chroma key), blend modes, crop, blurred backgrounds
- Text, stickers, shapes, gradient backgrounds, transitions, filters and effects
- Captions from a script or .srt/.vtt files, with word-by-word highlight
- Auto bleep: finds swear words, bleeps or mutes them and censors the captions
- Record your screen, camera or a voiceover
- Fast export: your graphics card decodes and encodes, much faster than real time
- Export MP4/WebM video or audio only
- Built-in MCP server so AI assistants can edit with you

## Run from source

```
npm install
npm start
```

Build the installer with `npm run dist` (output in `dist/`).

## Third-party

Fast export uses [Mediabunny](https://github.com/Vanilagy/mediabunny) (MPL-2.0), included unchanged in `src/vendor`.

## License

MIT
