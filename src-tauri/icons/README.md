# Jarvis icons

Run `npm run desktop:icons` from the source root with Tauri CLI on the path.
The build renders [the D portrait](../../src/components/brand/jarvis-mark.tsx)
using React's static renderer and sharp. The desktop and web assets share
the live assistant's vector paths. Change the portrait, then regenerate.

- `src/app/icon.svg` uses heavier strokes for the browser tab.
- `src-tauri/dist/jarvis.svg` and `video/public/jarvis.svg` use the full drawing.
- `assets/icon.png` is the 1024 px transparent launcher image.
- `icon.icns`, `icon.ico` and the Windows and Linux PNG sizes are generated here.
- `tray.png` is an independent 36 px monochrome alpha mask. The macOS menu bar
  tints it using the system appearance. Windows and Linux use the colour icon.

This directory's binary files are build products. Regenerate them before a
fresh desktop build. Both the macOS development launcher and CI do this.
