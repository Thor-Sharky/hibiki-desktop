# Hibiki

Hibiki is a Windows desktop app for anime music discovery and small private listening rooms.

## Download and install

Open the [latest GitHub release](https://github.com/Thor-Sharky/hibiki-desktop/releases/latest), download the x64 `*-setup.exe` installer, and follow its prompts.

Hibiki is not code-signed yet, so Windows SmartScreen may show a warning. If WebView2 is missing, the installer downloads its runtime; that step needs an internet connection.

## Features

- Search imported Karaokebase metadata, save favourites, and play audio files from your own device.
- Create or join private rooms with a seven-character code. Friends do not need Hibiki accounts.
- Use chat, readiness, and synchronized votes over direct WebRTC data channels.
- Import metadata locally from a Karaokebase checkout. Hibiki does not copy karaoke audio or video.

The first version does not synchronize a local audio file across participants. Rooms use PeerJS Cloud for free signalling and direct peer connections; some restrictive networks may need TURN relay support, which is not included.

## Build from source

Requirements: Windows 10 or 11 (x64), Node.js, npm, and the Rust stable toolchain.

```powershell
npm ci
npm run tauri dev
```

To create Windows installers locally:

```powershell
npm run tauri build
```

The installer bundles are written under `src-tauri/target/release/bundle/`. Pushing a version tag such as `v0.1.0` also runs the GitHub Actions release workflow and uploads installers to a GitHub Release.

## Import Karaokebase metadata

In Hibiki, open **Discover → Import folder** and choose a Karaokebase checkout containing `karaokes/` and `tags/`. Hibiki reads `.kara.json` and tag JSON files, resolves common titles, series, and singer fields, then indexes them locally in SQLite.

Karaokebase is the karaoke database, not a blanket licence for its media. Its metadata is listed under ODbL and karaoke sync work under CC-BY-SA 4.0; follow the repository’s current licence and attribution terms when redistributing imported data. Audio and video may have separate rights. No Karaokebase data or media is bundled with Hibiki.

## Multiplayer notes

- The host owns the lobby state. A room supports up to eight players in this first pass; room state and chat are temporary.
- PeerJS Cloud provides the free shared signalling service. Chat, presence, and votes use direct WebRTC data channels after discovery.
- STUN is configured. No TURN relay is configured, so some restrictive networks cannot form direct peer connections.

## Stack

Tauri 2, Rust, React, TypeScript, Tailwind CSS, SQLite, and PeerJS/WebRTC.
