# Suivelle website and showcase

The public site at https://suivelle.cafetako.com has two parts, built into `showcase/dist`:

- `/`: the home page and a wiki covering every feature (`site/`). Pages are bare `<article>`
  HTML in `site/wiki/`; `site/layout.mjs` wraps them in the shared shell and builds the search
  index, and `site/nav.mjs` is the table of contents (sidebar, prev/next, search and the home
  page's turning page map all read it). Screenshots come from `docs/images/`. The animated
  interface demos (`site/src/demos.js`) are re-enactments with the demo's sample data.
- `/demo/`: the interactive in-memory sandbox of the real app described below (resets on refresh).

```bash
npm run showcase:build     # site, then the demo into dist/demo
npm run showcase:preview   # serves showcase/dist on http://localhost:1490
npx vite --config showcase/site/vite.config.ts   # site in dev mode, port 1490
```

Download buttons link straight to the `_x64-setup.exe` of the latest published GitHub release,
looked up at build time (with `GITHUB_TOKEN` in CI) and again by the page on load, so a release
published after the last deploy is picked up without rebuilding. While no release is published
(drafts are private), they open the releases page. Write `@download`, `@download-meta` and
`@releases` in site pages to use them.

To add a wiki page, write `site/wiki/<slug>.html` (a `<title>`, an `<h1>`, a `.lede` paragraph
and `<h2>` sections), then add it to `site/nav.mjs` with a blurb and the pages it links to.

## The interactive sandbox demo

An interactive in-memory showcase of Suivelle, plus a 60 fps product film. Every text edit, created page, canvas arrangement, and ink stroke lives strictly inside the visitor's browser tab and resets completely on refresh. File uploads are disabled, and nothing is sent to or saved on the web server.

- `suivelle-motion-showcase.mp4`: 1920x1080, 60 fps, about two minutes. Every motion in it is the real app's.
- `mock/`: an in-memory stand-in for the Rust backend (workspace "Hollow Orbit": pages, a sprint database with 18 records, a dashboard, search, tagged notes, and a native calendar with five fictional sessions). The frontend in `src/` is untouched; only `@tauri-apps/api/core` is swapped for `mock/tauri-core.ts`.
- `tools/`: the recorder. It drives the real UI with a visible cursor, captures a CDP screencast of headless Chrome, and assembles the MP4 with ffmpeg (virtual camera moves included).

## Open the mock-up

```bash
npx vite build --config showcase/vite.config.ts
npx vite preview --config showcase/vite.config.ts
```

Then open http://localhost:1488. (Built this way, the demo lives in `showcase/dist/demo`; `npm run showcase:preview` serves it at `/demo/` under the site.) Browse pages and records, press Ctrl+K to search, explore board/table/calendar/timeline views and dashboards, or open Settings to try themes and motion preferences.

All text editing, canvas drawing, and record/layout arrangements work in memory for the current tab and reset completely when the page is refreshed. File uploads and desktop-only features (native file dialogs, SQLite backups, system tray, local MCP server) remain disabled.

(The mock-up is served from a production build. In dev mode React StrictMode double-mounts the editor's block-handle plugin; that is a dev-only quirk of the app, not of the mock.)

## Re-record the film

Needs Chrome and ffmpeg on the machine, and the preview server above running.

```bash
cd showcase/tools
npm install
node film.mjs <frames-dir>
node assemble.mjs <frames-dir> ../suivelle-motion-showcase.mp4
```

`film.mjs` is the original storyboard (scenes, captions, camera). Its editing scenes predate the read-only showcase and need a revised storyboard before re-recording. `presenter.js` is the film-only layer: cursor, click rings, motion captions, title and end cards. It is injected by the recorder and is not part of the product UI.

## Refresh the README mock screenshots

Build the showcase, serve it on port 1492, then run the capture script from the repository root:

```bash
npx vite build --config showcase/vite.config.ts
npx vite preview --config showcase/vite.config.ts --port 1492 --strictPort
# In a second terminal:
node showcase/tools/readme-screenshots.mjs
```

The script writes seven `.png` images (`workspace-dark.png`, `workspace-light.png`, `project-board.png`, `project-table.png`, `calendar.png`, `dashboard.png`, `side-peek.png`) into `docs/images/`. It captures
the real frontend with fictional data in a fresh headless browser profile, pins
the sample date to October 14, 2026, and uses the Asia/Manila timezone. It defaults
to Chrome's Windows installation path; set `CHROME_PATH` for another installation.
An alternative preview URL can be passed as the first argument.
