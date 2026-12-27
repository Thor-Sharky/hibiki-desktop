import Peer, { type DataConnection, type PeerError } from "peerjs";

export type Participant = { id: string; name: string; isHost: boolean; ready: boolean };
export type ChatMessage = { id: string; senderId: string; name: string; text: string; at: number; self?: boolean };
export type MatchSnapshot = { left: string; right: string; votes: Record<string, string>; revealed: boolean };
export type YouTubePlayback = { videoId: string; action: "load" | "play" | "pause"; position: number; at: number; revision: number };
export type LobbySnapshot = {
  roomCode: string;
  isHost: boolean;
  selfId: string;
  connected: boolean;
  participants: Participant[];
  messages: ChatMessage[];
  match: MatchSnapshot | null;
  youtube: YouTubePlayback | null;
  error?: string;
};

type LobbyPacket =
  | { kind: "join"; name: string }
  | { kind: "ready"; value: boolean }
  | { kind: "vote"; songId: string }
  | { kind: "chat"; text: string }
  | { kind: "snapshot"; snapshot: LobbySnapshot };

const codeAlphabet = "23456789abcdefghjkmnpqrstuvwxyz";
const peerOptions = {
  debug: 0 as const,
  config: { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] },
};

function makeRoomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(7));
  return [...bytes].map((byte) => codeAlphabet[byte % codeAlphabet.length]).join("");
}

function getPeerError(error: PeerError<string>) {
  if (error.type === "peer-unavailable") return "Room not found. Check the code and ask the host to reopen it.";
  if (error.type === "unavailable-id") return "That room code is already taken. Please create a new room.";
  if (error.type === "network" || error.type === "server-error") return "PeerJS signaling could not be reached. Check your internet connection and try again.";
  return error.message || "The peer connection could not be opened.";
}

export class LobbyClient {
  snapshot: LobbySnapshot = { roomCode: "", isHost: false, selfId: "", connected: false, participants: [], messages: [], match: null, youtube: null };
  private peer: Peer | null = null;
  private hostConnection: DataConnection | null = null;
  private connections = new Map<string, DataConnection>();
  private listeners = new Set<(snapshot: LobbySnapshot) => void>();
  private errorListener: ((message: string) => void) | null = null;
  private disposed = false;

  subscribe(listener: (snapshot: LobbySnapshot) => void) {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => this.listeners.delete(listener);
  }

  onError(listener: (message: string) => void) { this.errorListener = listener; }

  private update(patch: Partial<LobbySnapshot>) {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener(this.snapshot);
  }

  private fail(message: string) {
    this.update({ error: message });
    this.errorListener?.(message);
  }

  create(displayName: string) {
    const code = makeRoomCode();
    this.snapshot = { roomCode: code, isHost: true, selfId: "host", connected: false, participants: [], messages: [], match: null, youtube: null };
    const peer = new Peer(code, peerOptions);
    this.peer = peer;
    peer.on("open", () => {
      if (this.disposed) return;
      this.update({ connected: true, participants: [{ id: "host", name: this.cleanName(displayName), isHost: true, ready: true }] });
      this.broadcast();
    });
    peer.on("connection", (connection) => this.acceptGuest(connection));
    peer.on("error", (error) => this.fail(getPeerError(error)));
    peer.on("disconnected", () => this.fail("The room service disconnected. Check your internet connection."));
  }

  join(code: string, displayName: string) {
    this.snapshot = { roomCode: code, isHost: false, selfId: "joining", connected: false, participants: [], messages: [], match: null, youtube: null };
    const peer = new Peer(peerOptions);
    this.peer = peer;
    peer.on("open", (id) => {
      if (this.disposed) return;
      this.update({ selfId: id });
      const connection = peer.connect(code, { reliable: true, serialization: "json" });
      this.hostConnection = connection;
      connection.on("open", () => {
        connection.send({ kind: "join", name: this.cleanName(displayName) } satisfies LobbyPacket);
      });
      connection.on("data", (data) => this.receiveSnapshot(data));
      connection.on("close", () => this.fail("The host closed the room."));
      connection.on("error", () => this.fail("The room connection dropped. Try joining again."));
    });
    peer.on("error", (error) => this.fail(getPeerError(error)));
  }

  private acceptGuest(connection: DataConnection) {
    if (this.disposed || !this.snapshot.isHost) { connection.close(); return; }
    if (this.connections.size >= 7) { connection.close(); this.fail("This room is full (8 players max)."); return; }
    this.connections.set(connection.peer, connection);
    connection.on("data", (data) => this.receiveGuestPacket(connection.peer, data));
    connection.on("close", () => {
      this.connections.delete(connection.peer);
      this.update({ participants: this.snapshot.participants.filter((person) => person.id !== connection.peer) });
      this.broadcast();
    });
    connection.on("error", () => {
      this.connections.delete(connection.peer);
      this.update({ participants: this.snapshot.participants.filter((person) => person.id !== connection.peer) });
      this.broadcast();
    });
  }

  private receiveGuestPacket(id: string, data: unknown) {
    const packet = data as Partial<LobbyPacket> | null;
    if (!packet || typeof packet.kind !== "string") return;
    if (packet.kind === "join" && "name" in packet && typeof packet.name === "string") {
      const participants = this.snapshot.participants.filter((person) => person.id !== id);
      participants.push({ id, name: this.cleanName(packet.name), isHost: false, ready: false });
      this.update({ participants, error: undefined });
      this.broadcast();
      return;
    }
    if (packet.kind === "ready" && "value" in packet && typeof packet.value === "boolean") {
      const ready = Boolean(packet.value);
      this.update({ participants: this.snapshot.participants.map((person) => person.id === id ? { ...person, ready } : person) });
      this.broadcast();
      return;
    }
    if (packet.kind === "vote" && "songId" in packet && typeof packet.songId === "string" && this.snapshot.match && !this.snapshot.match.revealed) {
      const choice = packet.songId;
      if (choice !== this.snapshot.match.left && choice !== this.snapshot.match.right) return;
      this.update({ match: { ...this.snapshot.match, votes: { ...this.snapshot.match.votes, [id]: choice } } });
      this.broadcast();
      return;
    }
    if (packet.kind === "chat" && "text" in packet && typeof packet.text === "string") {
      this.addMessage(id, packet.text);
    }
  }

  private receiveSnapshot(data: unknown) {
    const packet = data as Partial<LobbyPacket> | null;
    if (!packet || packet.kind !== "snapshot" || !("snapshot" in packet) || !packet.snapshot) return;
    const snapshot = packet.snapshot;
    const messages = snapshot.messages.map((message) => ({ ...message, self: message.senderId === this.snapshot.selfId }));
    this.snapshot = { ...snapshot, selfId: this.snapshot.selfId, isHost: false, connected: true, messages, error: undefined };
    for (const listener of this.listeners) listener(this.snapshot);
  }

  setReady(value: boolean) {
    if (this.snapshot.isHost) {
      this.update({ participants: this.snapshot.participants.map((person) => person.id === "host" ? { ...person, ready: value } : person) });
      this.broadcast();
    } else this.sendToHost({ kind: "ready", value });
  }

  startMatch(left: string, right: string) {
    if (!this.snapshot.isHost || left === right) return;
    this.update({ match: { left, right, votes: {}, revealed: false } });
    this.broadcast();
  }

  vote(songId: string) {
    if (!this.snapshot.match || this.snapshot.match.revealed) return;
    if (this.snapshot.isHost) {
      if (songId !== this.snapshot.match.left && songId !== this.snapshot.match.right) return;
      this.update({ match: { ...this.snapshot.match, votes: { ...this.snapshot.match.votes, host: songId } } });
      this.broadcast();
    } else this.sendToHost({ kind: "vote", songId });
  }

  revealResults() {
    if (!this.snapshot.isHost || !this.snapshot.match) return;
    this.update({ match: { ...this.snapshot.match, revealed: true } });
    this.broadcast();
  }

  shareYouTubeVideo(videoId: string) {
    if (!this.snapshot.isHost || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return;
    this.update({ youtube: { videoId, action: "load", position: 0, at: Date.now(), revision: (this.snapshot.youtube?.revision ?? 0) + 1 } });
    this.broadcast();
  }

  syncYouTubePlayback(action: "play" | "pause", position: number) {
    if (!this.snapshot.isHost || !this.snapshot.youtube) return;
    this.update({ youtube: { ...this.snapshot.youtube, action, position: Math.max(0, position), at: Date.now(), revision: this.snapshot.youtube.revision + 1 } });
    this.broadcast();
  }

  sendChat(text: string) {
    const cleaned = text.trim().slice(0, 240);
    if (!cleaned) return;
    if (this.snapshot.isHost) this.addMessage("host", cleaned);
    else this.sendToHost({ kind: "chat", text: cleaned });
  }

  private addMessage(id: string, text: string) {
    const person = this.snapshot.participants.find((participant) => participant.id === id);
    if (!person) return;
    const message: ChatMessage = { id: `${Date.now()}-${id}`, senderId: id, name: person.name, text: text.trim().slice(0, 240), at: Date.now() };
    this.update({ messages: [...this.snapshot.messages.slice(-49), message] });
    this.broadcast();
  }

  private sendToHost(packet: LobbyPacket) {
    if (this.hostConnection?.open) this.hostConnection.send(packet);
  }

  private broadcast() {
    if (!this.snapshot.isHost) return;
    const packet: LobbyPacket = { kind: "snapshot", snapshot: this.snapshot };
    for (const connection of this.connections.values()) if (connection.open) connection.send(packet);
  }

  private cleanName(name: string) { return name.trim().replace(/\s+/g, " ").slice(0, 20) || "Guest"; }

  leave() {
    if (this.disposed) return;
    this.disposed = true;
    this.hostConnection?.close();
    for (const connection of this.connections.values()) connection.close();
    this.connections.clear();
    this.peer?.destroy();
    this.listeners.clear();
  }
}
