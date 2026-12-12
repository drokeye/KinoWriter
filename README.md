# KinoWriter

A free, open-source, offline screenwriting app for desktop, built with Rust and Tauri.

**Status: early. You can type a screenplay; there are no pages or export yet.**

## What works now

Typing a screenplay in English: US feature spacing, Enter and Tab move between elements, `INT.`/`EXT.` start a scene heading, Ctrl+1 to Ctrl+6 set the element, undo and redo, dark and light themes, autosave of one script.

## Run it

Needs [Rust](https://rustup.rs), Node 22 or newer, and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

    npm install
    npm run tauri dev

Tests: `npm test` and `cargo test --manifest-path src-tauri/Cargo.toml`.

Your script is saved as `script.json` in the `org.kinowriter.desktop` folder of your app data directory (`%APPDATA%` on Windows). `script.json.bak` holds the save before it.

## Planned

- Industry screenplay formatting with customisable templates and title pages
- Indian-language dialogue alongside English
- Autosave, backups and draft history, stored on your machine
- Fountain, Final Draft (FDX), PDF and Word export
- Production revisions: locked pages, revision colours, scene numbers
- Optional, customisable Discord Rich Presence (off by default)
- No accounts, no telemetry, no subscription

The full plan is in the [design spec](docs/superpowers/specs/2026-12-12-kinowriter-design.md).

## License

[MIT](LICENSE)
