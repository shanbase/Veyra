// Minimal typings for the mumble-client / mumble-client-websocket packages
// (both are untyped CJS libraries). Only the surface Veyra uses is declared.

declare module "mumble-client" {
  import type { EventEmitter } from "node:events";
  import type { Duplex, Writable } from "node:stream";

  export interface MumblePosition {
    x: number;
    y: number;
    z: number;
  }

  export interface MumbleChannel {
    _id: number;
    name: string;
    users: MumbleUser[];
  }

  export interface MumbleUser extends EventEmitter {
    _id: number;
    username: string;
    channel?: MumbleChannel | null;
    setChannel(channel: MumbleChannel): void;
    setMute(mute: boolean): void;
  }

  export interface MumbleVoiceData {
    pcm: Float32Array;
    numberOfChannels: number;
    target: unknown;
    position?: MumblePosition | null;
  }

  export interface MumbleClient extends EventEmitter {
    self: MumbleUser;
    users: MumbleUser[];
    channels: MumbleChannel[];
    connectDataStream(stream: Duplex): Promise<MumbleClient>;
    createVoiceStream(target?: number, numberOfChannels?: number): Writable;
    getChannel(name: string): MumbleChannel | null;
    getChannelById(id: number): MumbleChannel | undefined;
    getUserById(id: number): MumbleUser | undefined;
    setSelfMute(mute: boolean): void;
    setSelfDeaf(deaf: boolean): void;
    disconnect(): void;
    // Internal send — used to create channels (no public helper exists).
    _send(message: { name: string; payload: Record<string, unknown> }): void;
  }

  export interface MumbleClientOptions {
    username: string;
    password?: string;
    tokens?: string[];
    clientSoftware?: string;
    codecs?: unknown;
    userVoiceTimeout?: number;
  }

  const MumbleClient: new (options: MumbleClientOptions) => MumbleClient;
  export default MumbleClient;
}

declare module "mumble-client-websocket" {
  import type { MumbleClient, MumbleClientOptions } from "mumble-client";

  export default function connect(
    address: string,
    options: MumbleClientOptions,
  ): Promise<MumbleClient>;
}
