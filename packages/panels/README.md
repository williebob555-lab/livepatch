# Panels

LivePatch's window: a bar, the bench, and the Library, Settings and Customize panels around it. The panels snap to the
sides of the bench and to each other, float above it, or go to a window of their own on another monitor. Layout, search,
pins and look are taken over from LiveBench.

    openLivePatch(document.body, connect())

- `dock.ts`: the panels' arrangement, on `dockview`. It is kept in localStorage (`livepatch.layout*`).
- `pins.ts`: cards that keep the levels and knobs of some gear in view. They snap to the corners of the bench.
- `library.ts`, `settings.ts`, `customize.ts`: one panel each. They share the bench's `Mirror`, so there is one undo.
- `mixer-window.ts`: `openMixer(document.body, connect(), id)` fills a window with one mixer and nothing else.

What the app has to provide:

- `popout.html` beside `index.html`, and `window.open` allowed for exactly that page. A panel in a window of its own is
  the same element, moved there, and still runs in the main page's code. Closing the window brings the panel back.
- esbuild loaders `.woff2=binary`, `.css=text`, `.webp=dataurl`.
- `window.livepatchApp.startAtLogin()` and `.setStartAtLogin(on)`. Without them that row is not shown.
- `window.livepatchApp.version()` and `.update`, for the section Updates and the button in the bar when one is ready.
- `window.livepatchWindow`, for the window of a mixer and its fullscreen. Without it, that is a pop-up of the browser.

Tests: `tests/`, each against a freshly started simulated core. A window can only be opened again at start where pop-ups need no click, as in
Electron. In a browser the panel comes back into the main window.
