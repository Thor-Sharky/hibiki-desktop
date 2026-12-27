import { useEffect, useRef, useState } from "react";
import type { YouTubePlayback } from "../lib/lobby";

type PlayerStateEvent = { data: number; target: YouTubePlayer };
type PlayerReadyEvent = { target: YouTubePlayer };
type YouTubePlayer = {
  cueVideoById: (videoId: string, startSeconds?: number) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getPlayerState: () => number;
  destroy: () => void;
};
type YouTubeApi = {
  Player: new (element: HTMLElement, options: {
    height: string;
    width: string;
    videoId: string;
    playerVars: Record<string, string | number>;
    events: {
      onReady: (event: PlayerReadyEvent) => void;
      onStateChange: (event: PlayerStateEvent) => void;
      onError: () => void;
      onAutoplayBlocked: () => void;
    };
  }) => YouTubePlayer;
  PlayerState: { PLAYING: number; PAUSED: number };
};

declare global {
  interface Window {
    YT?: YouTubeApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<YouTubeApi> | null = null;

function loadYouTubeApi(): Promise<YouTubeApi> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;

  apiPromise = new Promise<YouTubeApi>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      apiPromise = null;
      reject(new Error("YouTube player could not load. Check your connection."));
    }, 20000);
    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeout);
      if (window.YT?.Player) resolve(window.YT);
      else reject(new Error("YouTube player did not initialize."));
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = () => {
      window.clearTimeout(timeout);
      apiPromise = null;
      reject(new Error("YouTube player could not load. Check your connection."));
    };
    document.head.appendChild(script);
  });
  return apiPromise;
}

function expectedPosition(playback: YouTubePlayback) {
  return playback.action === "play" ? playback.position + Math.max(0, Date.now() - playback.at) / 1000 : playback.position;
}

function applyPlayback(player: YouTubePlayer, api: YouTubeApi, playback: YouTubePlayback) {
  if (playback.action === "load") {
    player.cueVideoById(playback.videoId, playback.position);
    return;
  }

  const position = expectedPosition(playback);
  if (Math.abs(player.getCurrentTime() - position) > 2.25) player.seekTo(position, true);
  if (playback.action === "play" && player.getPlayerState() !== api.PlayerState.PLAYING) player.playVideo();
  if (playback.action === "pause" && player.getPlayerState() !== api.PlayerState.PAUSED) player.pauseVideo();
}

export function YouTubeRoomPlayer({ playback, isHost, onHostState }: {
  playback: YouTubePlayback;
  isHost: boolean;
  onHostState: (action: "play" | "pause", position: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YouTubePlayer | null>(null);
  const apiRef = useRef<YouTubeApi | null>(null);
  const callbackRef = useRef(onHostState);
  const lastAppliedRevision = useRef(playback.revision);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => { callbackRef.current = onHostState; }, [onHostState]);

  useEffect(() => {
    let cancelled = false;
    void loadYouTubeApi().then((api) => {
      if (cancelled || !containerRef.current) return;
      apiRef.current = api;
      const player = new api.Player(containerRef.current, {
        width: "480",
        height: "270",
        videoId: playback.videoId,
        playerVars: {
          autoplay: 0,
          controls: 1,
          enablejsapi: 1,
          origin: window.location.origin,
          playsinline: 1,
          rel: 0,
        },
        events: {
          onReady: (event) => {
            playerRef.current = event.target;
            setReady(true);
            applyPlayback(event.target, api, playback);
          },
          onStateChange: (event) => {
            setError("");
            if (!isHost) return;
            if (event.data === api.PlayerState.PLAYING) callbackRef.current("play", event.target.getCurrentTime());
            if (event.data === api.PlayerState.PAUSED) callbackRef.current("pause", event.target.getCurrentTime());
          },
          onError: () => setError("This video cannot be embedded or is unavailable. Try another YouTube link."),
          onAutoplayBlocked: () => setError("Playback was blocked. Press Play in the YouTube player to join in."),
        },
      });
      playerRef.current = player;
    }).catch((reason: unknown) => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : "YouTube player could not load.");
    });

    return () => {
      cancelled = true;
      playerRef.current?.destroy();
      playerRef.current = null;
      apiRef.current = null;
    };
  // The parent keys this component by video ID, so a new ID gets a fresh player.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const player = playerRef.current;
    const api = apiRef.current;
    if (!ready || !player || !api || lastAppliedRevision.current === playback.revision) return;
    lastAppliedRevision.current = playback.revision;
    if (!isHost) applyPlayback(player, api, playback);
    else if (playback.action === "load") applyPlayback(player, api, playback);
  }, [isHost, playback, ready]);

  useEffect(() => {
    if (!isHost || !ready) return;
    const timer = window.setInterval(() => {
      const player = playerRef.current;
      const api = apiRef.current;
      if (player && api && player.getPlayerState() === api.PlayerState.PLAYING) {
        callbackRef.current("play", player.getCurrentTime());
      }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [isHost, ready]);

  return <div className="youtube-player-block">
    <div className="youtube-player-frame"><div className="youtube-player-mount" ref={containerRef} /></div>
    {error && <p className="youtube-player-message" role="status">{error}</p>}
    {!error && <p className="youtube-player-message">{isHost ? "Host controls playback. Everyone gets the same video." : "If playback doesn’t start, press Play in the YouTube player."}</p>}
  </div>;
}
