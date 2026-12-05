import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from "child_process";
import { ffmpegBin } from "@/lib/ffmpeg";
import { getStation, type LiveCue } from "@/lib/station";

const SAMPLE_RATE = 44_100;
const CHANNELS = 2;
const MP3_BYTES_PER_SEC = 16_000;
const PREROLL_MS = 1_500;
const RING_MS = 2_000;
const MAX_AHEAD_MS = 6_000;
const GRACE_MS = 20_000;
const SLOW_CLIENT_BYTES = 256_000;

type Client = {
  controller: ReadableStreamDefaultController<Uint8Array>;
  unlisten: () => void;
};

class ByteRing {
  private chunks: Buffer[] = [];
  private size = 0;

  constructor(private max = Math.ceil((MP3_BYTES_PER_SEC * RING_MS) / 1000) + 8_192) {}

  push(chunk: Buffer) {
    this.chunks.push(chunk);
    this.size += chunk.length;
    while (this.size > this.max && this.chunks.length > 1) {
      const first = this.chunks.shift()!;
      this.size -= first.length;
    }
  }

  burst() {
    const raw = Buffer.concat(this.chunks);
    const start = findFrame(raw);
    return start > 0 ? raw.subarray(start) : raw;
  }
}

function findFrame(buf: Buffer) {
  for (let i = 0; i < buf.length - 1; i += 1) {
    if (buf[i] === 0xff && (buf[i + 1]! & 0xe0) === 0xe0) return i;
  }
  return -1;
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class Broadcast {
  private encoder: ChildProcessWithoutNullStreams | null = null;
  private decoder: ChildProcess | null = null;
  private ring = new ByteRing();
  private pending: Buffer[] = [];
  private pendingBytes = 0;
  private clients = new Map<string, Client>();
  private running = false;
  private startedAt = 0;
  private sentBytes = 0;
  private sendTimer: NodeJS.Timeout | null = null;
  private stopTimer: NodeJS.Timeout | null = null;
  private stdinQueue: Promise<void> = Promise.resolve();

  subscribe(id: string, visitorId: string, countable = false): ReadableStream<Uint8Array> {
    if (this.stopTimer) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    const unlisten = getStation().addStreamListener(visitorId, countable);
    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.clients.set(id, { controller, unlisten });
        const burst = this.ring.burst();
        if (burst.length) {
          try {
            controller.enqueue(new Uint8Array(burst));
          } catch {
            this.drop(id);
            return;
          }
        }
        this.ensureRunning();
      },
      cancel: () => this.drop(id),
    });
  }

  private drop(id: string) {
    const client = this.clients.get(id);
    if (!client) return;
    this.clients.delete(id);
    try {
      client.unlisten();
    } catch {
      /* already */
    }
    try {
      client.controller.close();
    } catch {
      /* already */
    }
    this.maybeStop();
  }

  private maybeStop() {
    if (this.clients.size > 0) return;
    this.stopTimer = setTimeout(() => {
      this.stopTimer = null;
      if (this.clients.size === 0) this.stop();
    }, GRACE_MS);
  }

  private ensureRunning() {
    if (this.running) return;
    this.running = true;
    this.startEncoder();
    this.startedAt = Date.now();
    this.sentBytes = 0;
    this.startPacer();
    void this.produce();
  }

  private startPacer() {
    if (this.sendTimer) return;
    this.sendTimer = setInterval(() => this.pace(), 40);
  }

  private pace() {
    if (!this.running) return;
    const elapsed = Date.now() - this.startedAt;
    const budget = Math.floor(((elapsed + PREROLL_MS) * MP3_BYTES_PER_SEC) / 1000);
    while (this.pending.length && this.sentBytes < budget) {
      const chunk = this.pending.shift()!;
      this.pendingBytes -= chunk.length;
      this.sentBytes += chunk.length;
      this.ring.push(chunk);
      for (const [id, client] of this.clients) {
        const desired = client.controller.desiredSize;
        if (desired !== null && desired < -SLOW_CLIENT_BYTES) {
          this.drop(id);
          continue;
        }
        try {
          client.controller.enqueue(new Uint8Array(chunk));
        } catch {
          this.drop(id);
        }
      }
    }
  }

  private startEncoder() {
    this.killEncoder();
    const encoder = spawn(
      ffmpegBin(),
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "s16le",
        "-ar",
        String(SAMPLE_RATE),
        "-ac",
        String(CHANNELS),
        "-i",
        "pipe:0",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "128k",
        "-ar",
        String(SAMPLE_RATE),
        "-ac",
        String(CHANNELS),
        "-f",
        "mp3",
        "-write_xing",
        "0",
        "-id3v2_version",
        "0",
        "pipe:1",
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    encoder.stdout.on("data", (chunk: Buffer) => {
      this.pending.push(chunk);
      this.pendingBytes += chunk.length;
    });
    encoder.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString().trim();
      if (text) console.error("[radio] encoder", text);
    });
    encoder.on("exit", (code, signal) => {
      if (this.running && this.encoder === encoder) {
        console.error(`[radio] encoder exited ${code ?? signal}`);
        this.encoder = null;
        if (this.clients.size) {
          this.startEncoder();
        }
      }
    });
    this.encoder = encoder;
    // Prime the MP3 encoder so the first real audio is not eaten by encoder delay.
    this.writePcm(silencePcm(0.12));
  }

  private writePcm(pcm: Buffer) {
    const stdin = this.encoder?.stdin;
    if (!stdin || stdin.destroyed) return;
    this.stdinQueue = this.stdinQueue.then(
      () =>
        new Promise<void>((resolve) => {
          if (!stdin.writable || stdin.destroyed) {
            resolve();
            return;
          }
          const ok = stdin.write(pcm);
          if (ok) {
            resolve();
            return;
          }
          stdin.once("drain", () => resolve());
        }),
    );
  }

  private async waitForHeadroom() {
    while (this.running && this.pendingBytes > (MP3_BYTES_PER_SEC * MAX_AHEAD_MS) / 1000) {
      await delay(40);
    }
  }

  private async produce() {
    try {
      while (this.running && (this.clients.size > 0 || this.pendingBytes > 0 || this.stopTimer)) {
        if (this.clients.size === 0 && !this.stopTimer) break;
        await this.waitForHeadroom();
        if (!this.running) break;
        if (this.clients.size === 0 && this.pendingBytes === 0) {
          await delay(100);
          continue;
        }
        const station = getStation();
        await station.ensureLive();
        const cue = await station.liveCue();
        await this.feedCue(cue);
      }
    } catch (error) {
      console.error("[radio] broadcast failed", error);
    } finally {
      if (this.running && this.clients.size > 0) {
        console.error("[radio] restarting broadcast");
        this.killDecoder();
        this.startEncoder();
        this.startedAt = Date.now();
        this.sentBytes = 0;
        void this.produce();
        return;
      }
      this.stop();
    }
  }

  private async feedCue(cue: LiveCue) {
    if (cue.remainingMs < 80 || cue.kind === "silence" || !cue.file) {
      const seconds = Math.min(0.4, Math.max(0.12, cue.remainingMs / 1000 || 0.2));
      this.writePcm(silencePcm(seconds));
      await delay(Math.min(400, Math.max(80, cue.remainingMs || 200)));
      return;
    }
    await this.feedFile(cue.file, cue.offsetMs / 1000, cue.remainingMs / 1000, cue.kind === "talk");
  }

  private feedFile(file: string, offsetSec: number, durationSec: number, talk: boolean) {
    this.killDecoder();
    const duration = Math.max(0.05, durationSec);
    const offset = Math.max(0, offsetSec);
    const args = ["-hide_banner", "-loglevel", "error"];
    // Accurate mid-file cuts for speech so the first word of a late join is not shaved off twice.
    if (talk) args.push("-i", file, "-ss", offset.toFixed(3));
    else args.push("-ss", offset.toFixed(3), "-i", file);
    args.push(
      "-t",
      duration.toFixed(3),
      "-f",
      "s16le",
      "-ac",
      String(CHANNELS),
      "-ar",
      String(SAMPLE_RATE),
      "pipe:1",
    );
    const decoder = spawn(ffmpegBin(), args, { stdio: ["ignore", "pipe", "pipe"] });
    this.decoder = decoder;
    return new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        this.killDecoder();
        resolve();
      };
      decoder.stderr.on("data", (chunk: Buffer) => {
        const text = chunk.toString().trim();
        if (text) console.error("[radio] decoder", text);
      });
      decoder.stdout.on("data", (pcm: Buffer) => {
        this.writePcm(pcm);
        if (this.pendingBytes > (MP3_BYTES_PER_SEC * MAX_AHEAD_MS) / 1000) decoder.stdout?.pause();
      });
      const resume = setInterval(() => {
        if (!this.running) {
          clearInterval(resume);
          finish();
          return;
        }
        if (this.pendingBytes <= (MP3_BYTES_PER_SEC * MAX_AHEAD_MS) / 2000) decoder.stdout?.resume();
      }, 40);
      decoder.on("close", () => {
        clearInterval(resume);
        finish();
      });
      decoder.on("error", (error) => {
        console.error("[radio] decoder failed", error);
        clearInterval(resume);
        finish();
      });
    });
  }

  private killDecoder() {
    if (!this.decoder) return;
    const decoder = this.decoder;
    this.decoder = null;
    try {
      decoder.stdout?.unpipe();
      decoder.kill("SIGKILL");
    } catch {
      /* already */
    }
  }

  private killEncoder() {
    this.killDecoder();
    if (!this.encoder) return;
    const encoder = this.encoder;
    this.encoder = null;
    try {
      encoder.stdin.end();
    } catch {
      /* already */
    }
    try {
      encoder.kill("SIGKILL");
    } catch {
      /* already */
    }
  }

  private stop() {
    this.running = false;
    if (this.sendTimer) {
      clearInterval(this.sendTimer);
      this.sendTimer = null;
    }
    this.killEncoder();
    this.pending = [];
    this.pendingBytes = 0;
    this.stdinQueue = Promise.resolve();
  }
}

function silencePcm(seconds: number) {
  const bytes = Math.round(seconds * SAMPLE_RATE * CHANNELS * 2);
  return Buffer.alloc(bytes - (bytes % (CHANNELS * 2)));
}

type Store = { broadcast: Broadcast };

export function getBroadcast() {
  const globalStore = globalThis as typeof globalThis & { __okanaganBroadcast?: Store };
  if (!globalStore.__okanaganBroadcast) {
    globalStore.__okanaganBroadcast = { broadcast: new Broadcast() };
  }
  return globalStore.__okanaganBroadcast.broadcast;
}
