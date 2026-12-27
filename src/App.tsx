import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ArrowDownToLine, ArrowLeft, Check, CircleHelp, Copy, Disc3, LockKeyhole, Minus,
  Plus, Play, Radio, Search, Send, Settings2, ShieldCheck, Sparkles, Square, Trophy, UsersRound, X,
} from "lucide-react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { catalogueIsImported, catalogueSongs, type Song } from "./data/catalogue";
import { LobbyClient, type LobbySnapshot } from "./lib/lobby";
import { parseYouTubeVideoId } from "./lib/youtube";
import { YouTubeRoomPlayer } from "./components/YouTubeRoomPlayer";
import "./App.css";

type Section = "Tournaments" | "Settings";
type Profile = { displayName: string; accent: string };
type Toast = { id: number; text: string; kind?: "error" | "success" };

const initialProfile: Profile = { displayName: "Mika", accent: "rose" };

function readLocalProfile(): Profile {
  try {
    const value = localStorage.getItem("hibiki-profile");
    if (!value) { localStorage.setItem("hibiki-design-accent-restored", "1"); return initialProfile; }
    const saved = { ...initialProfile, ...JSON.parse(value) };
    if (localStorage.getItem("hibiki-design-accent-restored") !== "1" && saved.accent === "amber") saved.accent = "rose";
    localStorage.setItem("hibiki-design-accent-restored", "1");
    return saved;
  } catch { return initialProfile; }
}

function openExternal(url: string) {
  if (isTauri()) void openUrl(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}

function App() {
  const [section, setSection] = useState<Section>("Tournaments");
  const [profile, setProfile] = useState<Profile>(initialProfile);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [query, setQuery] = useState("");
  const [catalogue, setCatalogue] = useState<Song[]>(catalogueSongs);
  const [queryResults, setQueryResults] = useState<Song[]>([]);
  const [hasCatalogueDatabase, setHasCatalogueDatabase] = useState(catalogueIsImported);
  const [catalogueCount, setCatalogueCount] = useState(catalogueSongs.length);
  const [hasMoreCatalogue, setHasMoreCatalogue] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [lobbySnapshot, setLobbySnapshot] = useState<LobbySnapshot | null>(null);
  const [pendingMatch, setPendingMatch] = useState<[string, string] | null>(null);
  const lobbyClient = useRef<LobbyClient | null>(null);

  useEffect(() => {
    let alive = true;
    async function load() {
      let next = readLocalProfile();
      if (isTauri()) {
        try {
          const saved = await invoke<Profile | null>("load_profile");
          if (saved?.displayName) next = saved;
          const count = await invoke<number>("catalogue_count");
          if (count > 0) {
            const firstPage = await invoke<Song[]>("search_catalogue", { query: "", filter: null, limit: 60, offset: 0 });
            if (alive) {
              setCatalogue(firstPage);
              setCatalogueCount(count);
              setHasCatalogueDatabase(true);
              setHasMoreCatalogue(firstPage.length < count);
            }
          }
        } catch (error) { console.warn("Could not load the local profile from SQLite", error); }
      }
      if (alive) { setProfile(next); setProfileLoaded(true); }
    }
    void load();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!isTauri() || !hasCatalogueDatabase || !query.trim()) return;
    setQueryResults([]);
    setHasMoreCatalogue(false);
    let active = true;
    const timeout = window.setTimeout(async () => {
      try {
        const results = await invoke<Song[]>("search_catalogue", { query, filter: null, limit: 60, offset: 0 });
        if (active) {
          setQueryResults(results);
          setHasMoreCatalogue(results.length === 60);
        }
      } catch (error) { console.warn("Could not search the local catalogue", error); }
    }, query ? 180 : 0);
    return () => { active = false; window.clearTimeout(timeout); };
  }, [query, hasCatalogueDatabase]);

  useEffect(() => { if (profileLoaded) localStorage.setItem("hibiki-profile", JSON.stringify(profile)); }, [profile, profileLoaded]);
  useEffect(() => () => { lobbyClient.current?.leave(); }, []);
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(id);
  }, [toast]);
  useEffect(() => {
    const handler = () => setSection("Settings");
    window.addEventListener("hibiki:open-settings", handler);
    return () => window.removeEventListener("hibiki:open-settings", handler);
  }, []);
  useEffect(() => {
    if (!isTauri()) return;
    const appWindow = getCurrentWindow();
    let alive = true;
    let unlisten: (() => void) | undefined;
    void appWindow.isMaximized().then((maximized) => { if (alive) setWindowMaximized(maximized); });
    void appWindow.onResized(async () => {
      const maximized = await appWindow.isMaximized();
      if (alive) setWindowMaximized(maximized);
    }).then((stopListening) => {
      if (alive) unlisten = stopListening;
      else stopListening();
    });
    return () => { alive = false; unlisten?.(); };
  }, []);

  const filteredSongs = useMemo(() => {
    const value = query.trim().toLocaleLowerCase();
    if (!value) return catalogue;
    if (hasCatalogueDatabase) return queryResults;
    return catalogue.filter((song) => [song.title, song.artist, song.anime, song.kind].some((item) => item.toLocaleLowerCase().includes(value)));
  }, [catalogue, hasCatalogueDatabase, query, queryResults]);

  function notify(text: string, kind?: Toast["kind"]) { setToast({ id: Date.now(), text, kind }); }
  async function saveProfile(next: Profile) {
    setProfile(next);
    localStorage.setItem("hibiki-design-accent-restored", "1");
    if (isTauri()) {
      try { await invoke("save_profile", { displayName: next.displayName, accent: next.accent }); }
      catch (error) { console.error("Could not save the local profile", error); notify("Profile could not be saved to SQLite", "error"); }
    }
  }
  async function importCatalogue() {
    if (!isTauri()) { notify("Folder import is available in the Windows desktop app", "error"); return; }
    try {
      const selected = await open({ directory: true, multiple: false, title: "Choose the Karaokebase folder" });
      if (typeof selected !== "string") return;
      notify("Importing Karaokebase metadata…");
      const count = await invoke<number>("import_karaokebase", { sourcePath: selected });
      const firstPage = await invoke<Song[]>("search_catalogue", { query: "", filter: null, limit: 60, offset: 0 });
      setCatalogue(firstPage);
      setQueryResults([]);
      setCatalogueCount(count);
      setHasCatalogueDatabase(count > 0);
      setHasMoreCatalogue(firstPage.length < count);
      setQuery("");
      notify(`Imported ${count.toLocaleString()} metadata records`, "success");
    } catch (error) {
      console.error("Karaokebase import failed", error);
      notify(String(error), "error");
    }
  }
  async function loadMoreCatalogue() {
    if (!isTauri() || !hasCatalogueDatabase || !hasMoreCatalogue) return;
    try {
      const searched = Boolean(query.trim());
      const currentLength = searched ? queryResults.length : catalogue.length;
      const nextPage = await invoke<Song[]>("search_catalogue", { query: searched ? query : "", filter: null, limit: 60, offset: currentLength });
      if (searched) setQueryResults((current) => [...current, ...nextPage]);
      else setCatalogue((current) => [...current, ...nextPage]);
      setHasMoreCatalogue(nextPage.length === 60);
    } catch (error) { notify(`Could not load more entries: ${String(error)}`, "error"); }
  }
  function openLobbyClient(client: LobbyClient, message: string) {
    lobbyClient.current?.leave();
    lobbyClient.current = client;
    client.subscribe((snapshot) => { setLobbySnapshot(snapshot); if (snapshot.error) notify(snapshot.error, "error"); });
    client.onError((message) => notify(message, "error"));
    setLobbySnapshot(client.snapshot);
    notify(message, "success");
  }
  function createLobby(pair?: [string, string]) {
    setPendingMatch(pair ?? null);
    const client = new LobbyClient();
    openLobbyClient(client, "Opening a free peer-to-peer room…");
    client.create(profile.displayName);
  }
  function joinLobby(rawCode: string) {
    const cleaned = rawCode.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (cleaned.length !== 7) { notify("Enter the 7-character room code", "error"); return; }
    const client = new LobbyClient();
    openLobbyClient(client, "Looking for your room…");
    client.join(cleaned, profile.displayName);
  }
  function leaveLobby() {
    lobbyClient.current?.leave(); lobbyClient.current = null; setLobbySnapshot(null); notify("You left the room");
  }
  async function toggleWindowMaximize() {
    if (!isTauri()) return;
    const appWindow = getCurrentWindow();
    await appWindow.toggleMaximize();
    setWindowMaximized(await appWindow.isMaximized());
  }
  return <div className="app-window">
    {isTauri() && <header className="window-titlebar" data-tauri-drag-region onDoubleClick={(event) => {
      if ((event.target as HTMLElement).closest("button")) return;
      void toggleWindowMaximize();
    }}>
      <div className="window-controls">
        <button className="window-control" aria-label="Minimize" title="Minimize" onClick={() => void getCurrentWindow().minimize()}><Minus size={15} strokeWidth={1.7} /></button>
        <button className="window-control" aria-label={windowMaximized ? "Restore" : "Maximize"} title={windowMaximized ? "Restore" : "Maximize"} onClick={() => void toggleWindowMaximize()}>
          {windowMaximized ? <Copy size={13} strokeWidth={1.5} /> : <Square size={12} strokeWidth={1.5} />}
        </button>
        <button className="window-control close-control" aria-label="Close" title="Close" onClick={() => void getCurrentWindow().close()}><X size={16} strokeWidth={1.7} /></button>
      </div>
    </header>}
    <div className="app-shell" data-accent={profile.accent}>
      <aside className="sidebar tournament-sidebar">
        <button className="brand" onClick={() => { setSection("Tournaments"); if (lobbySnapshot) leaveLobby(); }} aria-label="Go to tournaments"><span className="brand-mark"><img src="/hibiki-mark.svg" alt="" /></span><span className="brand-name">hibiki<span>.</span></span></button>
        <RoomChatPanel snapshot={lobbySnapshot} client={lobbyClient.current} />
        <button className="profile-card" onClick={() => setSection("Settings")}><Avatar name={profile.displayName} size="small" /><span className="profile-copy"><strong>{profile.displayName}</strong><small>Player settings</small></span><Settings2 size={17} className="muted-icon" /></button>
      </aside>
      <main className="main-shell">
        <div className="page-scroll">
          {section === "Tournaments" && !lobbySnapshot && <TournamentPage profile={profile} songs={catalogue} visibleSongs={filteredSongs} query={query} setQuery={setQuery} createLobby={createLobby} joinLobby={joinLobby} onImport={importCatalogue} isImported={hasCatalogueDatabase} catalogueCount={catalogueCount} hasMore={hasMoreCatalogue} loadMore={loadMoreCatalogue} />}
          {section === "Tournaments" && lobbySnapshot && <LobbyRoom snapshot={lobbySnapshot} client={lobbyClient.current} leaveLobby={leaveLobby} songs={catalogue} pendingMatch={pendingMatch} />}
          {section === "Settings" && <SettingsPage profile={profile} saveProfile={saveProfile} />}
        </div>
      </main>
      {toast && <div key={toast.id} className={`toast ${toast.kind ?? ""}`}><span className="toast-indicator">{toast.kind === "error" ? <X size={14} /> : <Check size={14} />}</span>{toast.text}<button onClick={() => setToast(null)} aria-label="Dismiss"><X size={14} /></button></div>}
    </div>
  </div>;
}

function Avatar({ name, size = "normal" }: { name: string; size?: "tiny" | "small" | "normal" }) { return <span className={`avatar avatar-${size}`} aria-hidden="true">{name.trim().slice(0, 1).toUpperCase() || "?"}</span>; }
function PageIntro({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: React.ReactNode }) { return <div className="page-intro"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{action}</div>; }

function TournamentPage({ profile, songs, visibleSongs, query, setQuery, createLobby, joinLobby, onImport, isImported, catalogueCount, hasMore, loadMore }: { profile: Profile; songs: Song[]; visibleSongs: Song[]; query: string; setQuery: (query: string) => void; createLobby: (pair?: [string, string]) => void; joinLobby: (code: string) => void; onImport: () => void; isImported: boolean; catalogueCount: number; hasMore: boolean; loadMore: () => void }) {
  const [selected, setSelected] = useState<string[]>(() => songs.slice(0, 4).map((song) => song.id));
  const [roomCode, setRoomCode] = useState("");
  useEffect(() => { setSelected((current) => { const valid = current.filter((id) => songs.some((song) => song.id === id)); const extra = songs.filter((song) => !valid.includes(song.id)).slice(0, Math.max(0, 4 - valid.length)).map((song) => song.id); return [...valid, ...extra].slice(0, 16); }); }, [songs]);
  const toggle = (id: string) => setSelected((old) => old.includes(id) ? old.filter((songId) => songId !== id) : old.length < 16 ? [...old, id] : old);
  const lineup = songs.filter((song) => selected.includes(song.id));
  const left = lineup[0]; const right = lineup[1];
  function submitRoomCode(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (roomCode.length === 7) joinLobby(roomCode); }
  function startTournament() { createLobby(left && right ? [left.id, right.id] : undefined); }
  return <div className="content tournament-content">
    <div className="tournament-workspace">
      <section className="tournament-select-panel"><div className="panel-heading"><div><span className="eyebrow">SONG CATALOGUE</span><h2>Choose Songs</h2></div><div className="song-panel-actions"><span className="entry-count">{selected.length} / 16</span><button className="button button-ghost" onClick={onImport}><Plus size={14} /> {isImported ? "Update" : "Import"}</button></div></div>
        <label className="discover-search tournament-search"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search songs" aria-label="Search tournament songs" /></label>
        <div className="select-song-list">{visibleSongs.map((song) => <button key={song.id} className={`select-song ${selected.includes(song.id) ? "selected" : ""}`} onClick={() => toggle(song.id)}><span className={`select-mini-art ${song.coverClass}`} style={{ "--cover-color": song.color } as React.CSSProperties}>{song.coverGlyph}</span><span className="select-song-copy"><strong>{song.title}</strong><small>{song.artist} · {song.anime}</small></span><span className="check-circle">{selected.includes(song.id) && <Check size={13} />}</span></button>)}{!visibleSongs.length && <div className="empty-state"><Search size={21} /><strong>No songs found</strong><span>Try another title or import a catalogue.</span></div>}</div>
        {hasMore && <button className="button button-ghost tournament-load-more" onClick={loadMore}>Load more songs</button>}
        <div className="tournament-catalogue-note"><Disc3 size={14} /><span>{isImported ? `${catalogueCount.toLocaleString()} catalogue entries` : "Preview catalogue · metadata only"}</span></div>
      </section>
      <aside className="tournament-right-rail">
        <section className="game-settings-panel"><div className="panel-heading"><div><span className="eyebrow">GAME SETTINGS</span><h2>Opening round</h2></div><span className="round-badge">BEST OF 1</span></div>
          <div className="game-setting-list"><div><span>Match format</span><strong>Head to head</strong></div><div><span>Vote mode</span><strong>Solo or group</strong></div><div><span>Selected songs</span><strong>{selected.length} / 16</strong></div></div>
          <div className="settings-match-preview">{left && right ? <><MatchCard song={left} label="CONTENDER A" /><span className="versus">VS</span><MatchCard song={right} label="CONTENDER B" /></> : <div className="empty-bracket"><Trophy size={23} /><strong>Choose two songs</strong></div>}</div>
        </section>
        <section className="players-panel"><div className="panel-heading"><h2>Players</h2><span className="player-count">1</span></div><div className="participant-list"><div className="participant-row"><Avatar name={profile.displayName} size="small" /><div className="participant-info"><strong>{profile.displayName}<small>YOU</small></strong><span>Ready to host</span></div><span className="host-tag">HOST</span></div></div><p className="players-hint">Friends can join with a room code after you start.</p></section>
      </aside>
    </div>
    <section className="tournament-action-bar"><div className="join-tournament-action"><h2>Join a Tournament</h2><form className="tournament-join-form" onSubmit={submitRoomCode}><label><span className="sr-only">Tournament room code</span><input value={roomCode} onChange={(event) => setRoomCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 7))} placeholder="Enter Code" maxLength={7} aria-label="Tournament room code" /></label><button className="button button-ghost" type="submit" disabled={roomCode.length !== 7}><ArrowDownToLine size={15} /> Join</button></form></div><span className="tournament-action-divider" /><div className="start-tournament-action"><h2>Start a Tournament</h2><button className="button button-primary" onClick={startTournament} disabled={songs.length < 2}><Trophy size={16} /> Start</button></div></section>
  </div>;
}
function MatchCard({ song, label }: { song: Song; label: string }) { return <div className="match-card"><div className={`match-art ${song.coverClass}`} style={{ "--cover-color": song.color } as React.CSSProperties}><span>{song.coverGlyph}</span><small>{song.coverWord}</small></div><span className="eyebrow">{label}</span><strong>{song.title}</strong><small>{song.anime}</small></div>; }

function RoomChatPanel({ snapshot, client }: { snapshot: LobbySnapshot | null; client: LobbyClient | null }) {
  const [chatText, setChatText] = useState("");
  const messageEndRef = useRef<HTMLDivElement>(null);
  useEffect(() => { messageEndRef.current?.scrollIntoView({ behavior: "smooth" }); }, [snapshot?.messages.length]);
  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (chatText.trim() && snapshot?.connected) { client?.sendChat(chatText.trim()); setChatText(""); }
  }
  return <section className="room-chat-panel">
    <div className="room-chat-heading"><h2>Room Chat</h2>{snapshot && <span>SESSION ONLY</span>}</div>
    <div className="room-chat-messages">{snapshot?.messages.length ? snapshot.messages.map((message) => <div className={`chat-message ${message.self ? "self-message" : ""}`} key={message.id}><Avatar name={message.name} size="tiny" /><div><div className="chat-message-head"><strong>{message.name}</strong><small>{new Date(message.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</small></div><p>{message.text}</p></div></div>) : <div className="chat-empty"><span>{snapshot ? "Say hi to the room" : "Room chat"}</span><small>{snapshot ? "Messages disappear when the session ends." : "Start or join a tournament to chat."}</small></div>}<div ref={messageEndRef} /></div>
    <form className="room-chat-compose" onSubmit={sendMessage}><input value={chatText} onChange={(event) => setChatText(event.target.value.slice(0, 240))} placeholder="Send a message" aria-label="Send a message" disabled={!snapshot?.connected} /><button disabled={!chatText.trim() || !snapshot?.connected} aria-label="Send"><Send size={16} /></button></form>
  </section>;
}

function LobbyRoom({ snapshot, client, leaveLobby, songs, pendingMatch }: { snapshot: LobbySnapshot; client: LobbyClient | null; leaveLobby: () => void; songs: Song[]; pendingMatch: [string, string] | null }) {
  const [copied, setCopied] = useState(false);
  const [youtubeLink, setYoutubeLink] = useState("");
  const [youtubeError, setYoutubeError] = useState("");
  const match = snapshot.match;
  const leftSong = songs.find((song) => song.id === match?.left) ?? songs[0];
  const rightSong = songs.find((song) => song.id === match?.right) ?? songs[1];
  const currentVote = match?.votes?.[snapshot.selfId];
  const selfReady = snapshot.participants.find((person) => person.id === snapshot.selfId)?.ready ?? false;
  const totalVotes = Object.keys(match?.votes ?? {}).length;
  const leftVotes = Object.values(match?.votes ?? {}).filter((id) => id === leftSong?.id).length;
  const rightVotes = Object.values(match?.votes ?? {}).filter((id) => id === rightSong?.id).length;
  const winner = leftVotes > rightVotes ? leftSong : rightVotes > leftVotes ? rightSong : null;
  const winningVotes = Math.max(leftVotes, rightVotes);

  async function copyCode() {
    try { await navigator.clipboard.writeText(snapshot.roomCode); setCopied(true); window.setTimeout(() => setCopied(false), 1800); }
    catch { setCopied(false); }
  }
  function shareYouTubeLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const videoId = parseYouTubeVideoId(youtubeLink);
    if (!videoId) { setYoutubeError("Paste a valid YouTube video link."); return; }
    setYoutubeError(""); client?.shareYouTubeVideo(videoId); setYoutubeLink("");
  }
  function startMatch() {
    if (!songs[0] || !songs[1]) return;
    const [left, right] = pendingMatch ?? [songs[0].id, songs[1].id];
    client?.startMatch(left, right);
  }

  return <div className="content lobby-content">
    <div className="lobby-heading"><div><span className="eyebrow">TOURNAMENT ROOM</span><h1>{snapshot.isHost ? "Your tournament" : "Tournament room"}</h1></div><span className={`connection-chip ${snapshot.connected ? "online" : "connecting"}`}><span />{snapshot.connected ? "CONNECTED" : "CONNECTING"}</span></div>
    {!snapshot.connected && <div className="connection-banner"><span className="spinner" />{snapshot.error || "Connecting to the free signaling service…"}</div>}
    <div className="lobby-workspace">
      <section className="lobby-match-panel">
        <div className="panel-heading"><div><span className="eyebrow">HEAD-TO-HEAD</span><h2>{match ? "Choose your winner" : "Opening matchup"}</h2></div>{match && <span className={`voting-status ${match.revealed ? "revealed" : ""}`}>{match.revealed ? "RESULTS" : "VOTING OPEN"}</span>}</div>
        {match?.revealed ? <div className="winner-hero"><div className="winner-label">{winner ? "WINNER" : "TIE"}</div>{winner ? <><div className={`winner-art ${winner.coverClass}`} style={{ "--cover-color": winner.color } as React.CSSProperties}><span>{winner.coverGlyph}</span><small>{winner.coverWord}</small></div><h2>{winner.title}</h2><p>{winner.anime} · {winningVotes} vote{winningVotes === 1 ? "" : "s"}</p></> : <><div className="winner-art"><Trophy size={34} /></div><h2>Votes are tied</h2><p>{totalVotes} vote{totalVotes === 1 ? "" : "s"} cast</p></>}</div> : match && leftSong && rightSong ? <>
          <div className="lobby-matchup"><VoteCard song={leftSong} choice="A" selected={currentVote === leftSong.id} disabled={!snapshot.connected} onClick={() => client?.vote(leftSong.id)} votes={leftVotes} reveal={false} total={totalVotes} /><span className="versus lobby-versus">VS</span><VoteCard song={rightSong} choice="B" selected={currentVote === rightSong.id} disabled={!snapshot.connected} onClick={() => client?.vote(rightSong.id)} votes={rightVotes} reveal={false} total={totalVotes} /></div>
          <div className="voting-footer">{currentVote ? "Your vote is in" : "Choose the track you want to win"}</div>
        </> : <div className="match-empty"><div className="empty-vinyl"><Disc3 size={31} /></div><strong>Pick the opening matchup</strong><span>{snapshot.isHost ? "Start alone or invite friends before the first vote." : "The host is setting up the first vote."}</span><div className="empty-match-tiles"><span>TRACK A</span><b>VS</b><span>TRACK B</span></div></div>}
      </section>
      <aside className="lobby-side-column">
        <section className="youtube-room-panel"><div className="youtube-room-top"><div><span className="eyebrow">ROOM VIDEO</span><h2>{snapshot.youtube ? "Shared video" : "Add a video"}</h2></div><span className="youtube-source-pill"><Play size={13} fill="currentColor" /> YouTube</span></div>
          {snapshot.isHost && <form className="youtube-share-form" onSubmit={shareYouTubeLink}><label className="youtube-link-field"><span className="sr-only">YouTube video link</span><input value={youtubeLink} onChange={(event) => { setYoutubeLink(event.target.value); setYoutubeError(""); }} placeholder="Paste a YouTube link" aria-label="YouTube video link" /></label><button className="button button-light" type="submit" disabled={!snapshot.connected || !youtubeLink.trim()}><Play size={14} fill="currentColor" /> Share</button></form>}
          {youtubeError && <p className="youtube-form-error" role="alert">{youtubeError}</p>}
          {snapshot.youtube ? <YouTubeRoomPlayer key={snapshot.youtube.videoId} playback={snapshot.youtube} isHost={snapshot.isHost} onHostState={(action, position) => client?.syncYouTubePlayback(action, position)} /> : <p className="youtube-room-hint">{snapshot.isHost ? "Share one video for everyone in the room." : "Waiting for the host to share a video."}</p>}
        </section>
        <section className="players-panel"><div className="panel-heading"><h2>Players</h2><span className="player-count">{snapshot.participants.length}</span></div><div className="participant-list">{snapshot.participants.map((person) => <div className="participant-row" key={person.id}><Avatar name={person.name} size="small" /><div className="participant-info"><strong>{person.name}{person.id === snapshot.selfId && <small>YOU</small>}</strong><span>{person.isHost ? "Room host" : person.ready ? "Ready to vote" : "In the room"}</span></div>{person.isHost ? <span className="host-tag">HOST</span> : person.ready ? <Check size={16} className="ready-check" /> : <span className="participant-dot" />}</div>)}</div>{snapshot.participants.length === 1 && <p className="players-hint">Waiting for friends · share the room code below</p>}</section>
      </aside>
    </div>
    <footer className="lobby-action-bar"><div className="room-code-block"><span className="eyebrow">ROOM CODE</span><div className="room-code-display">{snapshot.roomCode.slice(0, 4).toUpperCase()} <span>{snapshot.roomCode.slice(4).toUpperCase()}</span></div><button onClick={copyCode}><Copy size={13} />{copied ? "Copied" : "Copy code"}</button></div><div className="lobby-action-buttons"><button className="button button-ghost" onClick={leaveLobby}><ArrowLeft size={15} /> Leave room</button>{snapshot.isHost && !match && <button className="button button-primary" disabled={!snapshot.connected || songs.length < 2} onClick={startMatch}><Trophy size={16} /> {snapshot.participants.length === 1 ? "Start solo matchup" : "Start matchup"}</button>}{snapshot.isHost && match && !match.revealed && <button className="button button-primary" onClick={() => client?.revealResults()}>Reveal results</button>}{!snapshot.isHost && <button className={`button ${selfReady ? "button-ready" : "button-primary"}`} disabled={!snapshot.connected} onClick={() => client?.setReady(!selfReady)}>{selfReady ? <Check size={16} /> : <Sparkles size={16} />}{selfReady ? "Ready" : "I'm ready"}</button>}</div></footer>
  </div>;
}
function VoteCard({ song, choice, selected, disabled, onClick, votes, reveal, total }: { song: Song; choice: string; selected: boolean; disabled: boolean; onClick: () => void; votes: number; reveal: boolean; total: number }) {
  const percent = total ? Math.round((votes / total) * 100) : 0;
  return <button className={`vote-card ${selected ? "vote-selected" : ""} ${reveal && votes > total - votes ? "vote-winner" : ""}`} disabled={disabled} onClick={onClick}><div className={`vote-art ${song.coverClass}`} style={{ "--cover-color": song.color } as React.CSSProperties}><span>{song.coverGlyph}</span><small>{song.coverWord}</small></div><span className="eyebrow">OPTION {choice}</span><strong>{song.title}</strong><small>{song.artist} · {song.anime}</small>{reveal ? <div className="vote-result"><span><i style={{ width: `${percent}%` }} /></span><b>{votes} · {percent}%</b></div> : <span className="vote-cta">{selected ? <><Check size={13} /> Selected</> : "Choose"}</span>}</button>;
}

function SettingsPage({ profile, saveProfile }: { profile: Profile; saveProfile: (profile: Profile) => void }) {
  const [name, setName] = useState(profile.displayName); const [accent, setAccent] = useState(profile.accent);
  useEffect(() => { setName(profile.displayName); setAccent(profile.accent); }, [profile.displayName, profile.accent]);
  return <div className="content"><PageIntro eyebrow="YOUR HIBIKI" title="A little personal." description="A local identity is all you need to show up in a room." /><div className="settings-grid"><section className="settings-card"><div className="settings-card-heading"><div><span className="eyebrow">LOCAL PROFILE</span><h2>Your name in the room</h2></div><Avatar name={name || "?"} /></div><label className="settings-label">DISPLAY NAME<input value={name} onChange={(event) => setName(event.target.value.slice(0, 20))} placeholder="Choose a name" maxLength={20} /></label><div className="settings-label">ACCENT COLOR<div className="accent-options">{[{ id: "violet", label: "Violet", color: "#a78bfa" }, { id: "rose", label: "Rose", color: "#b76e79" }, { id: "cyan", label: "Cyan", color: "#63d7d4" }, { id: "amber", label: "Amber", color: "#efb84f" }].map((item) => <button key={item.id} className={`accent-option ${accent === item.id ? "selected" : ""}`} style={{ "--swatch": item.color } as React.CSSProperties} onClick={() => setAccent(item.id)} aria-label={`${item.label} accent`}>{accent === item.id && <Check size={12} />}</button>)}</div></div><button className="button button-primary" disabled={!name.trim()} onClick={() => saveProfile({ displayName: name.trim(), accent })}>Save profile</button><span className="settings-footnote"><LockKeyhole size={13} /> Stored on this device only</span></section><section className="settings-card network-settings"><div className="settings-card-heading"><div><span className="eyebrow">NETWORK</span><h2>Free room setup</h2></div><span className="free-badge">FREE</span></div><div className="setting-row"><span className="setting-row-icon"><Radio size={17} /></span><div><strong>Signaling</strong><small>PeerJS Cloud · free shared service</small></div><span className="setting-state"><i />Ready</span></div><div className="setting-row"><span className="setting-row-icon"><UsersRound size={17} /></span><div><strong>Match updates</strong><small>Direct WebRTC data channels</small></div><span className="setting-state"><i />P2P</span></div><div className="setting-row"><span className="setting-row-icon"><CircleHelp size={17} /></span><div><strong>Relay fallback</strong><small>TURN not configured · some networks may fail</small></div><span className="setting-state muted-state">Optional</span></div><div className="network-info-box"><ShieldCheck size={16} /><span>There are no user accounts or monthly fees. The initial handshake relies on PeerJS’s free hosted service; availability and limits are outside this app’s control.</span></div></section></div><div className="source-credit-block"><span className="source-icon"><Disc3 size={18} /></span><div><strong>Karaokebase data</strong><p>Importable metadata is licensed separately from the audio and karaoke files. This app ships with preview metadata only.</p><button className="source-link-button" onClick={() => openExternal("https://github.com/karamoe/karaokebase")}>Repository and data license ↗</button></div></div></div>;
}

export default App;
