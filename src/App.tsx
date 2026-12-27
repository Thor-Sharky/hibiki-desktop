import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ArrowDownToLine, ArrowLeft, AudioLines, Check, ChevronDown, CircleHelp, Compass, Copy, Disc3,
  Headphones, Heart, Home, Library, ListMusic, LockKeyhole, MoreHorizontal, Music2, Pause, Play,
  Minus, Plus, Radio, Search, Send, Settings2, ShieldCheck, SkipBack, SkipForward, Sparkles, Square, Trophy,
  UsersRound, Volume2, X,
} from "lucide-react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { catalogueIsImported, catalogueSongs, type Song } from "./data/catalogue";
import { LobbyClient, type LobbySnapshot } from "./lib/lobby";
import { parseYouTubeVideoId, youtubeSearchUrl } from "./lib/youtube";
import { YouTubeRoomPlayer } from "./components/YouTubeRoomPlayer";
import "./App.css";

type Section = "Home" | "Discover" | "Library" | "Tournaments" | "Community" | "Settings";
type Profile = { displayName: string; accent: string };
type Toast = { id: number; text: string; kind?: "error" | "success" };

const initialProfile: Profile = { displayName: "Mika", accent: "rose" };
const navItems: { label: Section; icon: typeof Home }[] = [
  { label: "Home", icon: Home }, { label: "Discover", icon: Compass }, { label: "Library", icon: Library },
  { label: "Tournaments", icon: Trophy }, { label: "Community", icon: UsersRound },
];

function readLocalProfile(): Profile {
  try {
    const value = localStorage.getItem("hibiki-profile");
    return value ? { ...initialProfile, ...JSON.parse(value) } : initialProfile;
  } catch { return initialProfile; }
}

function openExternal(url: string) {
  if (isTauri()) void openUrl(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}

function App() {
  const [section, setSection] = useState<Section>("Home");
  const [profile, setProfile] = useState<Profile>(initialProfile);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [query, setQuery] = useState("");
  const [catalogueFilter, setCatalogueFilter] = useState("All music");
  const [catalogue, setCatalogue] = useState<Song[]>(catalogueSongs);
  const [hasCatalogueDatabase, setHasCatalogueDatabase] = useState(catalogueIsImported);
  const [catalogueCount, setCatalogueCount] = useState(catalogueSongs.length);
  const [hasMoreCatalogue, setHasMoreCatalogue] = useState(false);
  const [favourites, setFavourites] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem("hibiki-favourites") || "[]"); } catch { return []; }
  });
  const [toast, setToast] = useState<Toast | null>(null);
  const [activeSong, setActiveSong] = useState<Song | null>(null);
  const [localAudioUrl, setLocalAudioUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [volume, setVolume] = useState(0.7);
  const [audioProgress, setAudioProgress] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [lobbySnapshot, setLobbySnapshot] = useState<LobbySnapshot | null>(null);
  const [pendingMatch, setPendingMatch] = useState<[string, string] | null>(null);
  const lobbyClient = useRef<LobbyClient | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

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
    if (!isTauri() || !hasCatalogueDatabase) return;
    let active = true;
    const timeout = window.setTimeout(async () => {
      try {
        const results = await invoke<Song[]>("search_catalogue", { query, filter: catalogueFilter === "All music" ? null : catalogueFilter, limit: 60, offset: 0 });
        if (active) {
          setCatalogue(results);
          setHasMoreCatalogue(results.length === 60);
        }
      } catch (error) { console.warn("Could not search the local catalogue", error); }
    }, query ? 180 : 0);
    return () => { active = false; window.clearTimeout(timeout); };
  }, [query, hasCatalogueDatabase, catalogueFilter]);

  useEffect(() => { if (profileLoaded) localStorage.setItem("hibiki-profile", JSON.stringify(profile)); }, [profile, profileLoaded]);
  useEffect(() => { localStorage.setItem("hibiki-favourites", JSON.stringify(favourites)); }, [favourites]);
  useEffect(() => { if (audioRef.current) audioRef.current.volume = volume; }, [volume]);
  useEffect(() => () => { lobbyClient.current?.leave(); }, []);
  useEffect(() => () => { if (localAudioUrl) URL.revokeObjectURL(localAudioUrl); }, [localAudioUrl]);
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
    if (!value || hasCatalogueDatabase) return catalogue;
    return catalogue.filter((song) => [song.title, song.artist, song.anime, song.kind].some((item) => item.toLocaleLowerCase().includes(value)));
  }, [catalogue, hasCatalogueDatabase, query]);

  function notify(text: string, kind?: Toast["kind"]) { setToast({ id: Date.now(), text, kind }); }
  function toggleFavourite(songId: string) { setFavourites((old) => old.includes(songId) ? old.filter((id) => id !== songId) : [...old, songId]); }
  async function saveProfile(next: Profile) {
    setProfile(next);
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
      const nextPage = await invoke<Song[]>("search_catalogue", { query, filter: catalogueFilter === "All music" ? null : catalogueFilter, limit: 60, offset: catalogue.length });
      setCatalogue((current) => [...current, ...nextPage]);
      setHasMoreCatalogue(nextPage.length === 60);
    } catch (error) { notify(`Could not load more entries: ${String(error)}`, "error"); }
  }
  function playSong(song: Song) { audioRef.current?.pause(); setLocalAudioUrl(null); setActiveSong(song); setIsPlaying(false); setAudioProgress(0); setAudioDuration(0); notify("Catalogue entry selected · attach your own audio to listen", "success"); }
  function loadAudio(file?: File) {
    if (!file) return;
    if (localAudioUrl) URL.revokeObjectURL(localAudioUrl);
    const url = URL.createObjectURL(file);
    setLocalAudioUrl(url);
    setAudioProgress(0);
    setAudioDuration(0);
    setActiveSong({ id: `local-${file.name}-${file.lastModified}`, title: file.name.replace(/\.[^.]+$/, ""), artist: "Local audio", anime: "Your device", kind: "LOCAL FILE", year: new Date().getFullYear(), color: "#8872ff", coverClass: "cover-local", coverGlyph: "♫", coverWord: "LOCAL", availability: "local" });
    setIsPlaying(true);
    window.setTimeout(() => void audioRef.current?.play(), 0);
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
  function updateProgress() { if (audioRef.current) setAudioProgress(audioRef.current.currentTime || 0); }
  function togglePlayback() {
    const audio = audioRef.current;
    if (!localAudioUrl || !audio) { fileInputRef.current?.click(); return; }
    if (audio.paused) { void audio.play(); setIsPlaying(true); } else { audio.pause(); setIsPlaying(false); }
  }
  async function toggleWindowMaximize() {
    if (!isTauri()) return;
    const appWindow = getCurrentWindow();
    await appWindow.toggleMaximize();
    setWindowMaximized(await appWindow.isMaximized());
  }
  const accountActions = <div className="topbar-actions"><span className="connection-status"><span className="status-dot" /> FREE P2P ROOMS</span><button className="avatar-button" onClick={() => setSection("Settings")} aria-label="Open profile settings"><Avatar name={profile.displayName} size="tiny" /></button></div>;

  return <div className="app-window">
    {isTauri() && <header className="window-titlebar" data-tauri-drag-region onDoubleClick={(event) => {
      if ((event.target as HTMLElement).closest("button")) return;
      void toggleWindowMaximize();
    }}>
      {accountActions}
      <div className="window-controls">
        <button className="window-control" aria-label="Minimize" title="Minimize" onClick={() => void getCurrentWindow().minimize()}><Minus size={15} strokeWidth={1.7} /></button>
        <button className="window-control" aria-label={windowMaximized ? "Restore" : "Maximize"} title={windowMaximized ? "Restore" : "Maximize"} onClick={() => void toggleWindowMaximize()}>
          {windowMaximized ? <Copy size={13} strokeWidth={1.5} /> : <Square size={12} strokeWidth={1.5} />}
        </button>
        <button className="window-control close-control" aria-label="Close" title="Close" onClick={() => void getCurrentWindow().close()}><X size={16} strokeWidth={1.7} /></button>
      </div>
    </header>}
    <div className="app-shell" data-accent={profile.accent}>
    <aside className="sidebar">
      <button className="brand" onClick={() => setSection("Home")} aria-label="Go to home"><span className="brand-mark"><AudioLines size={19} strokeWidth={2.5} /></span><span className="brand-name">hibiki<span>.</span></span></button>
      <div className="sidebar-label">YOUR SPACE</div>
      <nav className="primary-nav" aria-label="Main navigation">{navItems.map(({ label, icon: Icon }) => <button key={label} className={`nav-item ${section === label ? "active" : ""}`} onClick={() => setSection(label)}><Icon size={18} strokeWidth={1.85} /><span>{label}</span>{label === "Community" && lobbySnapshot?.connected && <span className="nav-live-dot" />}</button>)}</nav>
      <div className="sidebar-rule" />
      <div className="sidebar-label library-label">YOUR LIBRARY <button className="icon-button mini" onClick={() => setSection("Library")} aria-label="Open playlists"><Plus size={15} /></button></div>
      <button className="nav-item sub-item" onClick={() => setSection("Library")}><Heart size={17} /><span>Liked songs</span></button>
      <button className="nav-item sub-item" onClick={() => setSection("Library")}><ListMusic size={17} /><span>My playlists</span></button>
      <div className="sidebar-spacer" />
      <button className={`nav-item settings-link ${section === "Settings" ? "active" : ""}`} onClick={() => setSection("Settings")}><Settings2 size={18} /><span>Settings</span></button>
      <div className="profile-card" onClick={() => setSection("Settings")} role="button" tabIndex={0} onKeyDown={(event) => event.key === "Enter" && setSection("Settings")}><Avatar name={profile.displayName} size="small" /><span className="profile-copy"><strong>{profile.displayName}</strong><small>Local profile</small></span><MoreHorizontal size={18} className="muted-icon" /></div>
    </aside>
    <main className="main-shell">
      {!isTauri() && <header className="topbar">{accountActions}</header>}
      <div className="page-scroll">
        {section === "Home" && <HomePage songs={catalogue} isImported={hasCatalogueDatabase} catalogueCount={catalogueCount} setSection={setSection} createLobby={createLobby} playSong={playSong} toggleFavourite={toggleFavourite} favourites={favourites} />}
        {section === "Discover" && <DiscoverPage query={query} setQuery={setQuery} filter={catalogueFilter} setFilter={setCatalogueFilter} songs={filteredSongs} playSong={playSong} toggleFavourite={toggleFavourite} favourites={favourites} onImport={importCatalogue} isImported={hasCatalogueDatabase} catalogueCount={catalogueCount} hasMore={hasMoreCatalogue} loadMore={loadMoreCatalogue} />}
        {section === "Library" && <LibraryPage songs={catalogue} favourites={favourites} playSong={playSong} toggleFavourite={toggleFavourite} />}
        {section === "Tournaments" && <TournamentPage songs={catalogue} createLobby={(pair) => { setSection("Community"); createLobby(pair); }} />}
        {section === "Community" && <CommunityPage profile={profile} snapshot={lobbySnapshot} createLobby={() => createLobby()} joinLobby={joinLobby} leaveLobby={leaveLobby} client={lobbyClient.current} songs={catalogue} pendingMatch={pendingMatch} />}
        {section === "Settings" && <SettingsPage profile={profile} saveProfile={saveProfile} />}
      </div>
      <PlayerBar song={activeSong} playing={isPlaying} togglePlayback={togglePlayback} loadAudio={() => fileInputRef.current?.click()} progress={audioProgress} duration={audioDuration} setProgress={(value) => { if (audioRef.current) audioRef.current.currentTime = value; setAudioProgress(value); }} volume={volume} setVolume={setVolume} />
    </main>
    <input ref={fileInputRef} type="file" accept="audio/*" hidden onChange={(event) => loadAudio(event.target.files?.[0])} />
      <audio ref={audioRef} src={localAudioUrl ?? undefined} onTimeUpdate={updateProgress} onLoadedMetadata={(event) => setAudioDuration(event.currentTarget.duration || 0)} onEnded={() => setIsPlaying(false)} onError={() => setIsPlaying(false)} />
    {toast && <div key={toast.id} className={`toast ${toast.kind ?? ""}`}><span className="toast-indicator">{toast.kind === "error" ? <X size={14} /> : <Check size={14} />}</span>{toast.text}<button onClick={() => setToast(null)} aria-label="Dismiss"><X size={14} /></button></div>}
    </div>
  </div>;
}

function Avatar({ name, size = "normal" }: { name: string; size?: "tiny" | "small" | "normal" }) { return <span className={`avatar avatar-${size}`} aria-hidden="true">{name.trim().slice(0, 1).toUpperCase() || "?"}</span>; }
function PageIntro({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: React.ReactNode }) { return <div className="page-intro"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{action}</div>; }

function HomePage({ songs, isImported, catalogueCount, setSection, createLobby, playSong, toggleFavourite, favourites }: { songs: Song[]; isImported: boolean; catalogueCount: number; setSection: (section: Section) => void; createLobby: () => void; playSong: (song: Song) => void; toggleFavourite: (id: string) => void; favourites: string[] }) {
  return <div className="content home-content">
    <div className="home-welcome"><div><div className="eyebrow">YOUR DAILY MIX, REIMAGINED</div><h1>Good evening,<br /><span>music fan.</span></h1><p>A little nostalgia. A lot of opening themes.</p></div><div className="welcome-orbit orbit-one" /><div className="welcome-orbit orbit-two" /><div className="welcome-spark">✳</div><div className="welcome-note note-one">♬</div><div className="welcome-note note-two">♪</div><div className="welcome-stamp">音楽<br /><small>ON AIR</small></div></div>
    <section className="home-quick-grid"><button className="quick-card discover-quick" onClick={() => setSection("Discover")}><span className="quick-icon"><Compass size={20} /></span><span><strong>Find your next opening</strong><small>Browse the catalogue</small></span><ArrowDownToLine className="quick-arrow" size={17} /></button><button className="quick-card room-quick" onClick={createLobby}><span className="quick-icon"><UsersRound size={20} /></span><span><strong>Start a listening room</strong><small>Free · no account · invite by code</small></span><ArrowDownToLine className="quick-arrow" size={17} /></button></section>
    <section className="section-block"><SectionHeading title="A few fan favourites" kicker="START HERE" action={<button className="text-link" onClick={() => setSection("Discover")}>See catalogue <span>↗</span></button>} /><div className="song-grid home-song-grid">{songs.slice(0, 4).map((song, index) => <SongCard key={song.id} song={song} number={index + 1} onPlay={playSong} favourite={favourites.includes(song.id)} onFavourite={toggleFavourite} />)}</div></section>
    <section className="home-bottom-grid"><div className="feature-panel"><div className="feature-icon"><Trophy size={20} /></div><div className="eyebrow">FRIENDLY COMPETITION</div><h2>Settle the<br />opening debate.</h2><p>Put two tracks head to head and let your group decide.</p><button className="button button-light" onClick={() => setSection("Tournaments")}>Build a bracket <ArrowLeft size={15} className="arrow-up-right" /></button><div className="feature-rings" /></div><div className="platform-note"><div className="platform-note-top"><span className="note-icon"><ShieldCheck size={18} /></span><span className="eyebrow">MADE FOR FRIEND GROUPS</span></div><h3>Rooms stay<br /><em>lightweight.</em></h3><p>Short codes, no signup, direct connections between players. Your audio stays on your device.</p><button className="text-link" onClick={() => setSection("Community")}>See how rooms work <span>↗</span></button></div></section>
    <div className="catalogue-credit">{isImported ? `${catalogueCount.toLocaleString()} imported catalogue entries` : "Catalogue preview only"} · no audio is bundled · <button onClick={() => openExternal("https://github.com/karamoe/karaokebase")}>Karaokebase</button></div>
  </div>;
}

function SectionHeading({ title, kicker, action }: { title: string; kicker: string; action?: React.ReactNode }) { return <div className="section-heading"><div><span className="eyebrow">{kicker}</span><h2>{title}</h2></div>{action}</div>; }
function SongCard({ song, number, onPlay, favourite, onFavourite }: { song: Song; number?: number; onPlay: (song: Song) => void; favourite: boolean; onFavourite: (id: string) => void }) {
  return <article className="song-card"><button className={`cover-art ${song.coverClass}`} style={{ "--cover-color": song.color } as React.CSSProperties} onClick={() => onPlay(song)} aria-label={`Select ${song.title}`}><span className="cover-index">{number ? String(number).padStart(2, "0") : song.kind}</span><span className="cover-symbol">{song.coverGlyph}</span><span className="cover-title">{song.coverWord}</span><span className="cover-circle" /><span className="cover-play"><Play size={16} fill="currentColor" /></span></button><div className="song-card-copy"><div className="song-title-row"><div><button className="song-title" onClick={() => onPlay(song)}>{song.title}</button><div className="song-artist">{song.artist}</div></div><button className={`heart-button ${favourite ? "liked" : ""}`} onClick={() => onFavourite(song.id)} aria-label={favourite ? "Remove from liked songs" : "Add to liked songs"}><Heart size={16} fill={favourite ? "currentColor" : "none"} /></button></div><div className="song-meta-line"><span>{song.anime}</span><span>{song.kind}</span></div><button className="youtube-search-button" onClick={() => openExternal(youtubeSearchUrl(song))}><Search size={11} /> Find on YouTube</button></div></article>;
}

function DiscoverPage({ query, setQuery, filter, setFilter, songs, playSong, toggleFavourite, favourites, onImport, isImported, catalogueCount, hasMore, loadMore }: { query: string; setQuery: (query: string) => void; filter: string; setFilter: (filter: string) => void; songs: Song[]; playSong: (song: Song) => void; toggleFavourite: (id: string) => void; favourites: string[]; onImport: () => void; isImported: boolean; catalogueCount: number; hasMore: boolean; loadMore: () => void }) {
  const visible = isImported || filter === "All music" ? songs : songs.filter((song) => song.kind.toLowerCase().includes(filter.toLowerCase()));
  return <div className="content"><PageIntro eyebrow="THE CATALOGUE" title="Find your sound." description="Search openings, endings and the anime that brought them to you." action={<button className="button button-ghost" onClick={onImport}><Plus size={15} /> {isImported ? "Reimport folder" : "Import folder"}</button>} /><div className="discover-search"><Search size={18} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search song, artist or anime…" /><kbd>⌘ K</kbd></div><div className="filter-row">{["All music", "Opening", "Ending", "Insert song"].map((value) => <button key={value} className={`filter-pill ${filter === value ? "selected" : ""}`} onClick={() => setFilter(value)}>{value}</button>)}<span className="result-count">{isImported ? `${catalogueCount.toLocaleString()} catalogue entries` : `${visible.length} preview entries`}</span></div><div className="catalogue-banner"><span className="catalogue-banner-icon"><Disc3 size={20} /></span><div><strong>{isImported ? "Karaokebase metadata imported" : "Preview catalogue"}</strong><p>{isImported ? `${catalogueCount.toLocaleString()} entries stored in your local SQLite database. Metadata only; add your own audio files to listen.` : "Choose the Karaokebase folder to import its catalogue metadata. Audio and video are not copied."}</p></div><span className="metadata-badge">METADATA ONLY</span></div>{visible.length ? <div className="song-grid discover-grid">{visible.map((song, index) => <SongCard key={song.id} song={song} number={index + 1} onPlay={playSong} favourite={favourites.includes(song.id)} onFavourite={toggleFavourite} />)}</div> : <div className="empty-state"><Search size={22} /><strong>No matches yet</strong><span>Try a song title, artist or series.</span></div>}{hasMore && isImported && <button className="button button-ghost load-more-button" onClick={loadMore}>Load more entries</button>}</div>;
}

function LibraryPage({ songs, favourites, playSong, toggleFavourite }: { songs: Song[]; favourites: string[]; playSong: (song: Song) => void; toggleFavourite: (id: string) => void }) {
  const liked = songs.filter((song) => favourites.includes(song.id));
  return <div className="content"><PageIntro eyebrow="YOUR COLLECTION" title="Your library." description="The tracks and playlists you want to come back to." action={<span className="soon-pill">PLAYLISTS NEXT</span>} /><div className="library-feature"><div className="library-heart"><Heart size={29} fill="currentColor" /></div><div><span className="eyebrow">COLLECTION</span><h2>Liked songs</h2><p>{liked.length} saved {liked.length === 1 ? "track" : "tracks"} · stored on this device</p></div><div className="library-orb" /></div>{liked.length ? <div className="song-grid discover-grid">{liked.map((song, index) => <SongCard key={song.id} song={song} number={index + 1} onPlay={playSong} favourite onFavourite={toggleFavourite} />)}</div> : <div className="empty-state"><Heart size={22} /><strong>Your favourites live here</strong><span>Tap the heart on any catalogue card to save it.</span></div>}<div className="playlist-placeholder"><span className="playlist-placeholder-icon"><ListMusic size={19} /></span><div><strong>Playlists are coming next</strong><p>This first pass saves favourites locally and keeps the room flow ready for tournaments.</p></div><span className="soon-pill">IN PROGRESS</span></div></div>;
}

function TournamentPage({ songs, createLobby }: { songs: Song[]; createLobby: (pair: [string, string]) => void }) {
  const [selected, setSelected] = useState<string[]>(songs.slice(0, 4).map((song) => song.id));
  const toggle = (id: string) => setSelected((old) => old.includes(id) ? old.filter((songId) => songId !== id) : old.length < 16 ? [...old, id] : old);
  const lineup = songs.filter((song) => selected.includes(song.id));
  const left = lineup[0]; const right = lineup[1];
  return <div className="content"><PageIntro eyebrow="THE BRACKET ROOM" title="Let the group decide." description="Pick two tracks, start a solo matchup, or invite friends to vote with you." action={<span className="private-pill"><LockKeyhole size={13} /> PRIVATE BY DEFAULT</span>} /><div className="tournament-setup-grid"><section className="tournament-select-panel"><div className="panel-heading"><div><span className="eyebrow">STEP 01 · PICK YOUR ENTRIES</span><h2>Choose tracks</h2></div><span className="entry-count">{selected.length} / 16</span></div><div className="select-song-list">{songs.map((song) => <button key={song.id} className={`select-song ${selected.includes(song.id) ? "selected" : ""}`} onClick={() => toggle(song.id)}><span className="select-mini-art" style={{ "--cover-color": song.color } as React.CSSProperties}>{song.coverGlyph}</span><span className="select-song-copy"><strong>{song.title}</strong><small>{song.anime}</small></span><span className="check-circle">{selected.includes(song.id) && <Check size={13} />}</span></button>)}</div><span className="tournament-hint">Choose at least two tracks. Your first two selections become the opening vote; you can vote solo or with friends.</span></section><section className="matchup-panel"><div className="panel-heading"><div><span className="eyebrow">STEP 02 · MATCHUP PREVIEW</span><h2>Opening round</h2></div><span className="round-badge">BEST OF 1</span></div>{left && right ? <><div className="matchup-cards"><MatchCard song={left} label="CONTENDER A" /><span className="versus">VS</span><MatchCard song={right} label="CONTENDER B" /></div><div className="matchup-note"><Sparkles size={15} /><span>{lineup.length} picks · {Math.max(1, Math.ceil(Math.log2(Math.max(lineup.length, 2))))} rounds to a winner</span></div><button className="button button-light full-button" onClick={() => createLobby([left.id, right.id])}><UsersRound size={16} /> Set up solo or group matchup</button></> : <div className="empty-bracket"><Trophy size={26} /><strong>Pick at least two tracks</strong><span>Your matchup preview will appear here.</span></div>}</section></div><div className="multiplayer-promise"><span className="promise-icon"><ShieldCheck size={18} /></span><div><strong>All votes stay in your group</strong><p>The room host shares matchup state over direct connections. There are no paid server accounts or subscriptions.</p></div></div></div>;
}
function MatchCard({ song, label }: { song: Song; label: string }) { return <div className="match-card"><div className={`match-art ${song.coverClass}`} style={{ "--cover-color": song.color } as React.CSSProperties}><span>{song.coverGlyph}</span><small>{song.coverWord}</small></div><span className="eyebrow">{label}</span><strong>{song.title}</strong><small>{song.anime}</small></div>; }

function CommunityPage({ profile, snapshot, createLobby, joinLobby, leaveLobby, client, songs, pendingMatch }: { profile: Profile; snapshot: LobbySnapshot | null; createLobby: () => void; joinLobby: (code: string) => void; leaveLobby: () => void; client: LobbyClient | null; songs: Song[]; pendingMatch: [string, string] | null }) {
  const [code, setCode] = useState("");
  if (snapshot) return <LobbyRoom snapshot={snapshot} client={client} leaveLobby={leaveLobby} songs={songs} pendingMatch={pendingMatch} />;
  return <div className="content"><PageIntro eyebrow="LISTEN TOGETHER" title="Bring your people." description="Spin up a private room in seconds. Share a short code, skip the signup." /><div className="community-hero"><div className="community-hero-copy"><div className="eyebrow">YOUR GROUP, YOUR PICKS</div><h2>Some songs are<br /><em>better shared.</em></h2><p>Open a room, invite your friends, and vote your way through the anime soundtrack debate.</p><div className="room-feature-tags"><span><LockKeyhole size={13} /> Code-only rooms</span><span><Headphones size={13} /> Direct connections</span><span><span className="tiny-free-dot" /> Always free</span></div></div><div className="community-orbit"><div className="orbit-planet planet-large"><AudioLines size={28} /></div><div className="orbit-planet planet-small p-one"><Music2 size={14} /></div><div className="orbit-planet planet-small p-two"><Trophy size={13} /></div><div className="orbit-dot" /><div className="orbit-path path-a" /><div className="orbit-path path-b" /><span className="orbit-caption">P2P<br />ROOM</span></div></div><div className="room-action-grid"><section className="room-action-card create-room-card"><span className="action-card-index">01 / HOST</span><div className="action-card-icon"><UsersRound size={19} /></div><h3>Start a new room</h3><p>Get a one-time code. Friends join with no account or setup.</p><button className="button button-primary full-button" onClick={createLobby}><Plus size={16} /> Create free room</button></section><section className="room-action-card join-room-card"><span className="action-card-index">02 / JOIN</span><div className="action-card-icon join-icon"><ArrowDownToLine size={19} /></div><h3>Join your friends</h3><p>Type the room code your host shared with you.</p><label className="code-input-wrap"><span>ROOM CODE</span><input value={code} onChange={(event) => setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 7))} onKeyDown={(event) => event.key === "Enter" && joinLobby(code)} placeholder="e.g. 7K3P9QX" maxLength={7} aria-label="Room code" /></label><button className="button button-light full-button" disabled={code.length !== 7} onClick={() => joinLobby(code)}><ArrowDownToLine size={16} /> Join room</button></section></div><div className="free-room-explainer"><div className="explainer-icon"><ShieldCheck size={17} /></div><div><strong>What “free” means here</strong><p>PeerJS Cloud handles room discovery for free; lobby messages travel directly between devices. No relay is configured, so some restrictive networks may need a future TURN fallback.</p></div><CircleHelp size={17} className="explainer-help" /></div><div className="community-footer-note"><Avatar name={profile.displayName} size="tiny" /><span>Joining as <strong>{profile.displayName}</strong></span><button onClick={() => window.dispatchEvent(new CustomEvent("hibiki:open-settings"))}>Edit profile <span>↗</span></button></div></div>;
}

function LobbyRoom({ snapshot, client, leaveLobby, songs, pendingMatch }: { snapshot: LobbySnapshot; client: LobbyClient | null; leaveLobby: () => void; songs: Song[]; pendingMatch: [string, string] | null }) {
  const [chatText, setChatText] = useState(""); const [copied, setCopied] = useState(false); const [youtubeLink, setYoutubeLink] = useState(""); const [youtubeError, setYoutubeError] = useState(""); const messageEndRef = useRef<HTMLDivElement>(null); const match = snapshot.match;
  useEffect(() => { messageEndRef.current?.scrollIntoView({ behavior: "smooth" }); }, [snapshot.messages.length]);
  async function copyCode() { try { await navigator.clipboard.writeText(snapshot.roomCode); setCopied(true); window.setTimeout(() => setCopied(false), 1800); } catch { setCopied(false); } }
  function shareYouTubeLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const videoId = parseYouTubeVideoId(youtubeLink);
    if (!videoId) { setYoutubeError("Paste a valid YouTube video link."); return; }
    setYoutubeError("");
    client?.shareYouTubeVideo(videoId);
    setYoutubeLink("");
  }
  const leftSong = songs.find((song) => song.id === match?.left) ?? songs[0]; const rightSong = songs.find((song) => song.id === match?.right) ?? songs[1]; const currentVote = match?.votes?.[snapshot.selfId]; const selfReady = snapshot.participants.find((person) => person.id === snapshot.selfId)?.ready ?? false;
  return <div className="content lobby-content"><div className="lobby-topline"><button className="back-link" onClick={leaveLobby}><ArrowLeft size={15} /> Leave room</button><span className={`connection-chip ${snapshot.connected ? "online" : "connecting"}`}><span />{snapshot.connected ? "CONNECTED" : "CONNECTING"}</span></div><div className="lobby-title-row"><div><div className="eyebrow">PRIVATE LISTENING ROOM</div><h1>{snapshot.isHost ? "Your room is ready." : "You made it in."}</h1><p>{snapshot.isHost ? "Share the code and get your crew together." : "Settle in. Your host is running the room."}</p></div><div className="room-code-block"><span className="eyebrow">ROOM CODE</span><div className="room-code-display">{snapshot.roomCode.slice(0, 4).toUpperCase()} <span>{snapshot.roomCode.slice(4).toUpperCase()}</span></div><button onClick={copyCode}><Copy size={13} />{copied ? "Copied" : "Copy code"}</button></div></div>{!snapshot.connected && <div className="connection-banner"><span className="spinner" />{snapshot.error || "Connecting to the free signaling service…"}</div>}
    <section className="youtube-room-panel">
      <div className="youtube-room-top"><div><span className="eyebrow">SHARED YOUTUBE PLAYER</span><h2>{snapshot.youtube ? "Video for the room" : "Play a YouTube video together"}</h2></div><span className="youtube-source-pill"><Play size={13} fill="currentColor" /> YouTube</span></div>
      {snapshot.isHost && <form className="youtube-share-form" onSubmit={shareYouTubeLink}><label className="youtube-link-field"><span className="sr-only">YouTube video link</span><input value={youtubeLink} onChange={(event) => { setYoutubeLink(event.target.value); setYoutubeError(""); }} placeholder="Paste a YouTube video link" aria-label="YouTube video link" /></label><button className="button button-light" type="submit" disabled={!snapshot.connected || !youtubeLink.trim()}><Play size={14} fill="currentColor" /> Share video</button></form>}
      {youtubeError && <p className="youtube-form-error" role="alert">{youtubeError}</p>}
      {snapshot.youtube ? <YouTubeRoomPlayer key={snapshot.youtube.videoId} playback={snapshot.youtube} isHost={snapshot.isHost} onHostState={(action, position) => client?.syncYouTubePlayback(action, position)} /> : <p className="youtube-room-hint">{snapshot.isHost ? "Paste a link once. Everyone in the room will load the same video." : "Waiting for the host to share a YouTube link."}</p>}
      <p className="youtube-room-footnote">YouTube streams to each device. Guests may need to press Play once because browsers can block remote autoplay.</p>
    </section>
    <div className="lobby-main-grid"><section className="lobby-party-panel"><div className="panel-heading"><div><span className="eyebrow">THE LISTENING PARTY</span><h2>Players <span className="player-count">{snapshot.participants.length}</span></h2></div><span className="party-avatar-stack">{snapshot.participants.slice(0, 4).map((person) => <Avatar key={person.id} name={person.name} size="tiny" />)}</span></div><div className="participant-list">{snapshot.participants.map((person) => <div className="participant-row" key={person.id}><Avatar name={person.name} size="small" /><div className="participant-info"><strong>{person.name}{person.id === snapshot.selfId && <small>YOU</small>}</strong><span>{person.isHost ? "Room host" : person.ready ? "Ready to vote" : "In the room"}</span></div>{person.isHost ? <span className="host-tag">HOST</span> : person.ready ? <Check size={16} className="ready-check" /> : <span className="participant-dot" />}</div>)}{snapshot.participants.length === 1 && <div className="waiting-guest"><span className="waiting-wave"><AudioLines size={17} /></span><span>Waiting for your friends to join…<small>Send them the code above</small></span></div>}</div><div className="party-controls">{snapshot.isHost ? <button className="button button-primary full-button" disabled={!snapshot.connected || songs.length < 2} onClick={() => { const [a, b] = pendingMatch ?? [songs[0].id, songs[1].id]; client?.startMatch(a, b); }}><Trophy size={16} /> {snapshot.participants.length === 1 ? "Start solo matchup" : "Start a matchup"}</button> : <button className={`button ${selfReady ? "button-ready" : "button-light"} full-button`} onClick={() => client?.setReady(!selfReady)}>{selfReady ? <Check size={16} /> : <Sparkles size={16} />}{selfReady ? "You're ready" : "I'm ready"}</button>}<span className="party-control-hint">{snapshot.isHost ? (snapshot.participants.length === 1 ? "Vote alone or invite friends first" : "Start when everyone has joined") : "Let the host know you're here"}</span></div></section>
      <section className="lobby-match-panel"><div className="panel-heading"><div><span className="eyebrow">THE MAIN EVENT</span><h2>{match ? "Matchup 01" : "Ready when you are"}</h2></div>{match && <span className={`voting-status ${match.revealed ? "revealed" : ""}`}>{match.revealed ? "RESULTS" : "VOTING OPEN"}</span>}</div>{match ? <><div className="lobby-matchup"><VoteCard song={leftSong} choice="A" selected={currentVote === leftSong.id} disabled={!snapshot.connected || match.revealed} onClick={() => client?.vote(leftSong.id)} votes={Object.values(match.votes ?? {}).filter((id) => id === leftSong.id).length} reveal={match.revealed} total={Object.keys(match.votes ?? {}).length} /><span className="versus lobby-versus">VS</span><VoteCard song={rightSong} choice="B" selected={currentVote === rightSong.id} disabled={!snapshot.connected || match.revealed} onClick={() => client?.vote(rightSong.id)} votes={Object.values(match.votes ?? {}).filter((id) => id === rightSong.id).length} reveal={match.revealed} total={Object.keys(match.votes ?? {}).length} /></div><div className="voting-footer"><span>{Object.keys(match.votes ?? {}).length} vote{Object.keys(match.votes ?? {}).length === 1 ? "" : "s"} in</span>{snapshot.isHost && <button className="text-link" onClick={() => client?.revealResults()}>{match.revealed ? "Results revealed" : "Reveal results"} <span>↗</span></button>}</div></> : <div className="match-empty"><div className="empty-vinyl"><Disc3 size={31} /></div><strong>The first matchup is waiting</strong><span>The host can start alone or wait for friends to join.</span><div className="empty-match-tiles"><span>TRACK A</span><b>VS</b><span>TRACK B</span></div></div>}</section></div>
    <div className="lobby-lower-grid"><section className="lobby-chat-panel"><div className="panel-heading"><div><span className="eyebrow">GROUP CHAT</span><h2>Room messages</h2></div><span className="chat-ephemeral">SESSION ONLY</span></div><div className="chat-scroll">{snapshot.messages.length ? snapshot.messages.map((message) => <div className={`chat-message ${message.self ? "self-message" : ""}`} key={message.id}><Avatar name={message.name} size="tiny" /><div><div className="chat-message-head"><strong>{message.name}</strong><small>{new Date(message.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</small></div><p>{message.text}</p></div></div>) : <div className="chat-empty"><span>Say hi to the room 👋</span><small>Messages disappear when the session ends.</small></div>}<div ref={messageEndRef} /></div><form className="chat-compose" onSubmit={(event) => { event.preventDefault(); if (chatText.trim()) { client?.sendChat(chatText.trim()); setChatText(""); } }}><input value={chatText} onChange={(event) => setChatText(event.target.value.slice(0, 240))} placeholder="Send a message…" aria-label="Send a message" disabled={!snapshot.connected} /><button disabled={!chatText.trim() || !snapshot.connected} aria-label="Send"><Send size={16} /></button></form></section><aside className="lobby-network-card"><span className="network-card-icon"><LockKeyhole size={17} /></span><div className="eyebrow">YOUR CONNECTION</div><h3>Direct by design.</h3><p>Room setup uses free PeerJS signaling. Player and vote updates travel directly between the room host and your device.</p><div className="network-line"><span className="network-green-dot" />{snapshot.connected && (!snapshot.isHost || snapshot.participants.length > 1) ? "Connected peer-to-peer" : "Ready for peer connection"}</div><div className="network-card-divider" /><span className="network-small-note">No lobby account. No subscription. Room closes when the host leaves.</span></aside></div>
  </div>;
}

function VoteCard({ song, choice, selected, disabled, onClick, votes, reveal, total }: { song: Song; choice: string; selected: boolean; disabled: boolean; onClick: () => void; votes: number; reveal: boolean; total: number }) {
  const percent = total ? Math.round((votes / total) * 100) : 0;
  return <button className={`vote-card ${selected ? "vote-selected" : ""} ${reveal && votes > total - votes ? "vote-winner" : ""}`} disabled={disabled} onClick={onClick}><div className={`vote-art ${song.coverClass}`} style={{ "--cover-color": song.color } as React.CSSProperties}><span>{song.coverGlyph}</span><small>{song.coverWord}</small></div><span className="eyebrow">OPTION {choice}</span><strong>{song.title}</strong><small>{song.artist} · {song.anime}</small>{reveal ? <div className="vote-result"><span><i style={{ width: `${percent}%` }} /></span><b>{votes} · {percent}%</b></div> : <span className="vote-cta">{selected ? <><Check size={13} /> Your vote</> : "Cast your vote"}</span>}</button>;
}

function SettingsPage({ profile, saveProfile }: { profile: Profile; saveProfile: (profile: Profile) => void }) {
  const [name, setName] = useState(profile.displayName); const [accent, setAccent] = useState(profile.accent);
  useEffect(() => { setName(profile.displayName); setAccent(profile.accent); }, [profile.displayName, profile.accent]);
  return <div className="content"><PageIntro eyebrow="YOUR HIBIKI" title="A little personal." description="A local identity is all you need to show up in a room." /><div className="settings-grid"><section className="settings-card"><div className="settings-card-heading"><div><span className="eyebrow">LOCAL PROFILE</span><h2>Your name in the room</h2></div><Avatar name={name || "?"} /></div><label className="settings-label">DISPLAY NAME<input value={name} onChange={(event) => setName(event.target.value.slice(0, 20))} placeholder="Choose a name" maxLength={20} /></label><div className="settings-label">ACCENT COLOR<div className="accent-options">{[{ id: "violet", label: "Violet", color: "#a78bfa" }, { id: "rose", label: "Rose", color: "#b76e79" }, { id: "cyan", label: "Cyan", color: "#63d7d4" }, { id: "amber", label: "Amber", color: "#e9bb74" }].map((item) => <button key={item.id} className={`accent-option ${accent === item.id ? "selected" : ""}`} style={{ "--swatch": item.color } as React.CSSProperties} onClick={() => setAccent(item.id)} aria-label={`${item.label} accent`}>{accent === item.id && <Check size={12} />}</button>)}</div></div><button className="button button-primary" disabled={!name.trim()} onClick={() => saveProfile({ displayName: name.trim(), accent })}>Save profile</button><span className="settings-footnote"><LockKeyhole size={13} /> Stored on this device only</span></section><section className="settings-card network-settings"><div className="settings-card-heading"><div><span className="eyebrow">NETWORK</span><h2>Free room setup</h2></div><span className="free-badge">FREE</span></div><div className="setting-row"><span className="setting-row-icon"><Radio size={17} /></span><div><strong>Signaling</strong><small>PeerJS Cloud · free shared service</small></div><span className="setting-state"><i />Ready</span></div><div className="setting-row"><span className="setting-row-icon"><UsersRound size={17} /></span><div><strong>Lobby traffic</strong><small>Direct WebRTC data channels</small></div><span className="setting-state"><i />P2P</span></div><div className="setting-row"><span className="setting-row-icon"><CircleHelp size={17} /></span><div><strong>Relay fallback</strong><small>TURN not configured · some networks may fail</small></div><span className="setting-state muted-state">Optional</span></div><div className="network-info-box"><ShieldCheck size={16} /><span>There are no user accounts or monthly fees. The initial handshake relies on PeerJS’s free hosted service; availability and limits are outside this app’s control.</span></div></section></div><div className="source-credit-block"><span className="source-icon"><Disc3 size={18} /></span><div><strong>Karaokebase data</strong><p>Importable metadata is licensed separately from the audio and karaoke files. This app ships with preview metadata only.</p><button className="source-link-button" onClick={() => openExternal("https://github.com/karamoe/karaokebase")}>Repository and data license ↗</button></div></div></div>;
}

function PlayerBar({ song, playing, togglePlayback, loadAudio, progress, duration, setProgress, volume, setVolume }: { song: Song | null; playing: boolean; togglePlayback: () => void; loadAudio: () => void; progress: number; duration: number; setProgress: (value: number) => void; volume: number; setVolume: (value: number) => void }) {
  return <footer className="player-bar"><div className="player-current"><div className={`player-thumb ${song?.coverClass ?? "empty-thumb"}`} style={{ "--cover-color": song?.color ?? "#3b3c48" } as React.CSSProperties}>{song ? <span>{song.coverGlyph}</span> : <Music2 size={17} />}</div><div className="player-track-copy"><strong>{song?.title ?? "Nothing playing"}</strong><small>{song ? song.artist : "Bring your own audio"}</small></div>{song && song.availability === "metadata" && <span className="no-audio-label">NO AUDIO</span>}</div><div className="player-controls"><div className="control-buttons"><button className="player-control muted" aria-label="Previous track" disabled><SkipBack size={15} fill="currentColor" /></button><button className="play-button" aria-label={playing ? "Pause" : "Play or load audio"} onClick={togglePlayback}>{playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}</button><button className="player-control muted" aria-label="Next track" disabled><SkipForward size={15} fill="currentColor" /></button></div><div className="progress-row"><span>{formatTime(progress)}</span><input aria-label="Playback position" type="range" min="0" max={duration || 100} value={Math.min(progress, duration || 100)} onChange={(event) => setProgress(Number(event.target.value))} disabled={!duration} /><span>{formatTime(duration)}</span></div></div><div className="player-extras"><button className="player-extra" onClick={loadAudio}><Plus size={16} /><span>Load audio</span></button><Volume2 size={17} className="volume-icon" /><input className="volume-slider" aria-label="Volume" type="range" min="0" max="1" step="0.05" value={volume} onChange={(event) => setVolume(Number(event.target.value))} /><ChevronDown size={14} className="player-caret" /></div></footer>;
}
function formatTime(seconds: number) { if (!Number.isFinite(seconds)) return "0:00"; return `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`; }

export default App;
