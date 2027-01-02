# Ribbon tablet preview (plan phase 1, first test build)

The plan for a ribbon-style maker on tablets lives in the Claude Doc
"Ribbon-style 2D game maker for tablets: implementation plan". This file says
what the first test build contains and how to make it.

## Two switches, both off by default

`src/config/features.ts` reads them once per page load.

| Switch | Build env | Query string | What it does |
|---|---|---|---|
| Ribbon | `VITE_RIBBON=1` | `?ribbon=1` | The HTML ribbon above the level editor (`src/ribbon/`) |
| Device saving | `VITE_SAVE_TO=device` | `?save=device` | Saves to this browser (IndexedDB) instead of Google Drive |

Off, the app is exactly what it was: `npm run build` and the live site are
unchanged, and every existing spec runs the code it ran before.

Device saving exists because a preview opened inside another site's frame (a
claude.ai link) cannot run Google's sign-in, so without it a tablet test could
not save one level. It answers the seven `driveClient.ts` calls from
`src/drive/deviceStore.ts`, so every library that already spoke Drive (levels,
worlds, skins, things, music, backgrounds, games) works on top of it with no
branch of its own. When the browser refuses IndexedDB, it falls back to memory
and the ribbon says "Saved for this visit only".

## Building the preview

```
npm run build:preview
```

writes `dist-preview/` with both switches on. The home-page track
(`menu-theme.mp3`, the owner's own music) is left out of the preview on
purpose, and the Menu stays silent without it.

## What the ribbon does in this build

- Quick Access Toolbar: Save, Undo, Redo, Play.
- File: level name, Save, Menu, Clear level (two taps).
- Home: Paint, Eraser, Move; Undo, Redo; Main, Sub, Up, Delete area (two taps); Play.
- Tiles: the Blocks gallery; Background and Music pickers.
- Objects: Markers, Enemies, Items, Decor and Mine galleries; Enemy size;
  Hero, Reskin, Set as default (two taps); Room.
- Play: Play from start.
- View: Auto, Classic or Single-line ribbon; Hide; Touch spacing.

Every command calls the same method its canvas control calls, so the two
never disagree; the canvas panels stay in place for now. Under 900px wide the
ribbon is one line of icons; a long press on anything shows what it does; the
first touch turns on Touch spacing (48px targets instead of 44px).

## Left for later phases

- Hiding the canvas's own header and side panels so the level gets the room
  (the grid position is fixed arithmetic today, see CLAUDE.md).
- A "More" menu in single-line mode (it scrolls sideways for now).
- Contextual tabs, Logic and Share tabs, share codes, export and import.
- PWA install and offline, and device saving as the default for everyone.
