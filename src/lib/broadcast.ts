import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from "child_process";
import { ffmpegBin } from "@/lib/ffmpeg";
import { getStation, type LiveCue } from "@/lib/station";

const SAMPLE_RATE = 44_100;
const CHANNELS = 2;
const MP3_BYTES_PER_SEC = 16_000;
// Lead over real time. The pipe runs this far ahead of the clock, and a new listener is handed the
// same amount as an instant burst, so phones on cellular have ~15s of cushion before they can run dry.
const PREROLL_MS = 15_000;
const RING_MS = 15_000;
const MAX_AHEAD_MS = 19_000;
// The decoder pauses at MAX_AHEAD_MS and resumes here. This must stay above PREROLL_MS: the pacer
// sends up to PREROLL_MS ahead of the clock, so if the decoder were allowed to drain below that
// the pipe would run dry and listeners would see a multi-second gap in byte arrival.
const RESUME_AHEAD_MS = PREROLL_MS + 1_000;
// If the producer falls this far behind the wall clock, skip forward to live instead of drifting.
const UNDERRUN_MS = 1_500;
// Silence primed into the encoder plus its own delay: content lands this much after its byte time.
const PRIME_MS = 145;
const PCM_BYTES_PER_MS = (SAMPLE_RATE * CHANNELS * 2) / 1000;
const MP3_BYTES_PER_MS = MP3_BYTES_PER_SEC / 1000;
const GRACE_MS = 20_000;
// A client this far behind (about 60s of audio) is not reading at all; the burst alone is ~250KB.
const SLOW_CLIENT_BYTES = 1_000_000;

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
  // The station-clock moment of the next PCM sample we will write. It runs a few
  // seconds ahead of the wall clock; it is how the producer knows where it is, so
  // the tail of a song is never fed twice.
  private cursor = 0;
  // Station-clock moment of the first byte sent to listeners. With sentBytes it
  // gives the timeline position of the audio that has left the server.
  private origin = 0;
  private sentBytes = 0;
  private sendTimer: NodeJS.Timeout | null = null;
  private stopTimer: NodeJS.Timeout | null = null;
  private stdinQueue: Promise<void> = Promise.resolve();

  // Station-clock time of the first byte each listener was sent, keyed by the stream id the page chose.
  // The page adds the audio element's playback position to it to know exactly what is in the speakers.
  private starts = new Map<string, number>();

  streamStartMs(id: string): number | null {
    return this.starts.get(id) ?? null;
  }

  subscribe(id: string, visitorId: string, countable = false, sid = ""): ReadableStream<Uint8Array> {
    if (this.stopTimer) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    const unlisten = getStation().addStreamListener(visitorId, countable);
    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.clients.set(id, { controller, unlisten });
        // Start (or restart) the timeline first: a first listener must not read a clock that is not set.
        this.ensureRunning();
        const burst = this.ring.burst();
        // Safari sends a probe request for the same URL and aborts it. Each request is its own
        // connection (id is unique); the page's sid only picks where the start time is stored, and the
        // latest request for a sid is the one that plays.
        if (sid) this.starts.set(sid, Math.round(this.sentPositionMs() - burst.length / MP3_BYTES_PER_MS));
        if (this.starts.size > 200) {
          const oldest = this.starts.keys().next().value;
          if (oldest !== undefined) this.starts.delete(oldest);
        }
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
    this.resetClock();
    this.startEncoder();
    this.startPacer();
    void this.produce();
  }

  private resetClock() {
    this.cursor = Date.now();
    this.origin = this.cursor;
    this.sentBytes = 0;
    this.pending = [];
    this.pendingBytes = 0;
    // The ring belongs to the old timeline. Handing it to a new listener would play stale audio
    // and break the start-time mapping.
    this.ring = new ByteRing();
  }

  // Station-clock time of the audio at the end of what has been sent to listeners.
  private sentPositionMs() {
    return this.origin + this.sentBytes / MP3_BYTES_PER_MS - PRIME_MS;
  }

  // How far the audio in the pipe runs ahead of the wall clock. Null if not streaming.
  streamAheadMs(): number | null {
    if (!this.running || this.sentBytes <= 0) return null;
    return Math.round(this.sentPositionMs() - Date.now());
  }

  private aheadMs() {
    return this.cursor - Date.now();
  }

  private startPacer() {
    if (this.sendTimer) return;
    this.sendTimer = setInterval(() => this.pace(), 40);
  }

  private pace() {
    if (!this.running) return;
    const wall = Date.now();
    // Send up to the lead allowed by the clock, in slices so bytes reach listeners in a steady
    // trickle instead of whatever size the encoder happened to flush.
    while (this.pending.length) {
      const allowed = Math.floor(((wall + PREROLL_MS - this.origin) * MP3_BYTES_PER_MS) - this.sentBytes);
      if (allowed < 256) break;
      let chunk = this.pending[0]!;
      if (chunk.length > allowed) {
        this.pending[0] = chunk.subarray(allowed);
        chunk = chunk.subarray(0, allowed);
      } else {
        this.pending.shift();
      }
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
    // A write still waiting on the old encoder's drain would block every later write.
    this.stdinQueue = Promise.resolve();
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
          this.killDecoder();
          this.resetClock();
          this.startEncoder();
        }
      }
    });
    this.encoder = encoder;
    // Prime the MP3 encoder so the first real audio is not eaten by encoder delay.
    this.writePcm(silencePcm(0.12));
  }

  // Write audio that belongs on the timeline and move the cursor past it.
  private feedPcm(pcm: Buffer) {
    this.cursor += pcm.length / PCM_BYTES_PER_MS;
    this.writePcm(pcm);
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
    while (this.running && this.aheadMs() > MAX_AHEAD_MS) {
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
        const wall = Date.now();
        const behind = wall - this.cursor;
        if (behind > UNDERRUN_MS) {
          // Fell behind (slow clip, busy box). Rejoin live rather than play late forever.
          console.error(`[radio] stream was ${Math.round(behind)}ms behind live, skipping ahead`);
          this.cursor = wall;
          this.origin += behind;
        }
        const cue = await station.liveCue(this.cursor);
        await this.feedCue(cue);
      }
    } catch (error) {
      console.error("[radio] broadcast failed", error);
    } finally {
      if (this.running && this.clients.size > 0) {
        console.error("[radio] restarting broadcast");
        this.killDecoder();
        this.resetClock();
        this.startEncoder();
        void this.produce();
        return;
      }
      this.stop();
    }
  }

  private async feedCue(cue: LiveCue) {
    if (cue.remainingMs < 80 || cue.kind === "silence" || !cue.file) {
      // Quiet for as long as the segment still has to run, in short steps so the
      // cursor lands exactly on the next segment.
      const seconds = Math.min(0.5, Math.max(0.01, cue.remainingMs / 1000));
      this.feedPcm(silencePcm(seconds));
      await delay(10);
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
      let fedBytes = 0;
      const finish = () => {
        if (settled) return;
        settled = true;
        this.killDecoder();
        if (this.running) {
          // Land exactly on the end of the segment. A file that came up short is
          // padded with quiet, in steps small enough to avoid a tight retry loop.
          const deficitMs = duration * 1000 - fedBytes / PCM_BYTES_PER_MS;
          if (deficitMs > 15) {
            const padMs = Math.min(deficitMs, deficitMs > 1500 ? 1000 : deficitMs);
            this.feedPcm(silencePcm(padMs / 1000));
          }
        }
        resolve();
      };
      decoder.stderr.on("data", (chunk: Buffer) => {
        const text = chunk.toString().trim();
        if (text) console.error("[radio] decoder", text);
      });
      decoder.stdout.on("data", (pcm: Buffer) => {
        if (settled) return;
        fedBytes += pcm.length;
        this.feedPcm(pcm);
        if (this.aheadMs() > MAX_AHEAD_MS) decoder.stdout?.pause();
      });
      const resume = setInterval(() => {
        if (!this.running) {
          clearInterval(resume);
          finish();
          return;
        }
        if (this.aheadMs() <= RESUME_AHEAD_MS) decoder.stdout?.resume();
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
    this.sentBytes = 0;
    this.ring = new ByteRing();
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
