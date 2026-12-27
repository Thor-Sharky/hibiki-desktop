# Hibiki Arena

Hibiki is a Windows desktop app for anime soundtrack tournaments. Pick songs, create a head-to-head matchup, and vote alone or with a room of friends.

## Download and install

Open the [latest GitHub release](https://github.com/Thor-Sharky/hibiki-desktop/releases/latest), download the x64 `*-setup.exe` installer, and follow its prompts.

Hibiki is not code-signed yet, so Windows SmartScreen may show a warning. If WebView2 is missing, the installer downloads its runtime; that step needs an internet connection.

## Tournament features

- Build a matchup from the included preview catalogue or import metadata from a Karaokebase checkout.
- Search songs, artists, and anime while choosing up to 16 entries.
- Start a matchup by yourself or host a free room for friends.
- Join with a seven-character room code. Friends do not need Hibiki accounts.
- Vote together, reveal the room results, chat, and share one YouTube video link for the matchup.

Hibiki does not bundle karaoke audio or video and does not download YouTube media. Each room member loads the host's shared YouTube link on their own device. An internet connection is required. Rooms use PeerJS Cloud for free signaling and direct peer connections; some restrictive networks may need TURN relay support, which is not included.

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

The installer bundles are written under `src-tauri/target/release/bundle/`. Pushing a version tag such as `v0.6.0` runs the GitHub Actions release workflow and uploads installers to a GitHub Release.

## Import Karaokebase metadata

In Hibiki, open **Tournament desk → Import catalogue** and choose a Karaokebase checkout containing `karaokes/` and `tags/`. Hibiki reads `.kara.json` and tag JSON files and indexes the metadata locally in SQLite.

Karaokebase does not include YouTube video IDs. In a room, the host chooses a YouTube video and shares its link. The app synchronizes the selected video and host playback position with the room.

Karaokebase metadata and karaoke media have separate licence terms. Follow the repository's current attribution and licence requirements if you redistribute imported data. No Karaokebase data or media is bundled with Hibiki.

## Multiplayer notes

- The host owns the room state. A room supports up to eight players; room state and chat are temporary.
- PeerJS Cloud provides the free shared signaling service. Presence, votes, YouTube IDs, and playback updates use direct WebRTC data channels after discovery.
- YouTube embeds remain visible with YouTube controls. Video availability, ads, and autoplay behavior are handled by YouTube.
- STUN is configured. No TURN relay is configured, so some restrictive networks cannot form direct peer connections.

## Stack

Tauri 2, Rust, React, TypeScript, Tailwind CSS, SQLite, and PeerJS/WebRTC.
