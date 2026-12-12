<img src="src-tauri/icons/128x128.png" alt="KinoWriter logo" width="96">

# KinoWriter

A free, open-source, offline screenwriting app for desktop, built with Rust and Tauri.

**Status: 1.0.1, first test release.** GitHub Actions builds the Windows, macOS and Linux installers and checks that each one starts. Only Windows has been tried by a person.

- [Install](docs/INSTALL.md)
- [Testing guide](docs/TESTING.md)

## Features

- **Writing:** automatic screenplay formatting, Enter and Tab flow, suggestions for names, places and times, dual dialogue, notes, spellcheck, focus mode, dark and light themes.
- **Pages:** live page breaks with (MORE) and (CONT'D), title page, headers and footers. Templates for US and A4 features, TV one-hour, half-hour and multi-camera, stage play and audio drama (the last two are beta), all editable.
- **Organise:** projects, search, archive, index cards, outline, scene colours and synopses, find and replace, rename a character or location, reports and writing goals.
- **Safety:** autosave every 2 seconds, history with compare and restore, a second backup folder, and no overwriting of a file changed outside the app.
- **Production:** locked scene numbers and pages with A-pages, revision marks, omitted scenes, sides, watermarks.
- **Files:** export PDF, Fountain, Final Draft (FDX), Word, HTML and text; print; import Fountain and FDX.
- **Discord Rich Presence:** off by default; only the text can be changed.
- No accounts, no telemetry, no subscription.

English only for now. Indian-language scripts are planned.

## Build it

Needs [Rust](https://rustup.rs), Node 22 or newer, and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

    npm install
    npm run tauri dev      # run
    npm run tauri build    # installer, in src-tauri/target/release/bundle

Tests: `npm test`, `npm run check` and `cargo test --manifest-path src-tauri/Cargo.toml`.

## License

MIT. See [LICENSE](LICENSE) and [third-party notices](THIRD-PARTY.md).
