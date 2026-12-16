import {
  AudioModule,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
  useAudioRecorderState,
  type RecordingOptions,
} from "expo-audio";
import { useEffect, useRef, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { sendCallin } from "../api";
import { COLORS } from "../config";
import type { Radio } from "../useRadio";

const MAX_SECONDS = 30;
const MIN_MS = 1000;

// Mono AAC in an .m4a, the same container iPhone Safari sends from the website. 30 s stays well under the 2 MB limit.
const CALL_PRESET: RecordingOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  numberOfChannels: 1,
  bitRate: 96000,
};

type Phase = "idle" | "recording" | "recorded" | "sending" | "sent" | "denied" | "error";

/** "Call the station": record up to 30 seconds, listen back, send. Clean calls go on the air at the next host break. */
export function CallIn({ radio }: { radio: Radio }) {
  const recorder = useAudioRecorder(CALL_PRESET);
  const recState = useAudioRecorderState(recorder, 250);
  const preview = useAudioPlayer(null);
  const previewStatus = useAudioPlayerStatus(preview);
  const [phase, setPhase] = useState<Phase>("idle");
  const [name, setName] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [takeUri, setTakeUri] = useState<string | null>(null);
  const [onAir, setOnAir] = useState(true);
  const resumeRadio = useRef(false);

  const elapsed = Math.floor((recState.durationMillis ?? 0) / 1000);
  const left = Math.max(0, MAX_SECONDS - elapsed);

  async function start() {
    setMessage(null);
    setTakeUri(null);
    const permission = await requestRecordingPermissionsAsync().catch(() => null);
    if (!permission?.granted) {
      setPhase("denied");
      setMessage("The microphone is off for this app. Turn it on in Settings to call in.");
      return;
    }
    // Quiet the station so the mic doesn't pick it up.
    resumeRadio.current = await radio.holdForMic();
    try {
      await recorder.prepareToRecordAsync();
      recorder.record({ forDuration: MAX_SECONDS });
      setPhase("recording");
    } catch {
      await radio.releaseMic(resumeRadio.current);
      setPhase("error");
      setMessage("Couldn't start the microphone. Try again.");
    }
  }

  async function finish() {
    const duration = recorder.getStatus().durationMillis;
    try {
      await recorder.stop();
    } catch {
      // already stopped by the 30 second limit
    }
    await radio.releaseMic(resumeRadio.current);
    resumeRadio.current = false;
    const uri = recorder.uri;
    if (!uri || duration < MIN_MS) {
      setPhase("error");
      setMessage("That was too short. Hold on a second longer and try again.");
      return;
    }
    setTakeUri(uri);
    preview.replace({ uri });
    setPhase("recorded");
  }

  // The recorder stops itself at 30 seconds.
  useEffect(() => {
    if (phase === "recording" && !recState.isRecording && (recState.durationMillis ?? 0) >= (MAX_SECONDS - 0.5) * 1000) {
      void finish();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, recState.isRecording, recState.durationMillis]);

  async function send() {
    if (!takeUri) return;
    preview.pause();
    setPhase("sending");
    setMessage(null);
    const result = await sendCallin(takeUri, name);
    if (result.ok) {
      setOnAir(result.onAir);
      setPhase("sent");
      setTakeUri(null);
    } else {
      setPhase("recorded");
      setMessage(result.error);
    }
  }

  function reset() {
    preview.pause();
    setTakeUri(null);
    setMessage(null);
    setPhase("idle");
  }

  function togglePreview() {
    if (previewStatus.playing) {
      preview.pause();
      return;
    }
    if (previewStatus.didJustFinish || previewStatus.currentTime >= previewStatus.duration - 0.2) void preview.seekTo(0);
    preview.play();
  }

  return (
    <View style={styles.card}>
      <Text style={styles.kicker}>CALL THE STATION</Text>
      <Text style={styles.title}>Say hi on the air</Text>
      <Text style={styles.body}>
        Record up to 30 seconds. Shout out a friend, answer today's question, or tell us what you're up to. Clean calls play at the next host break.
      </Text>
      <Text style={styles.fine}>
        By sending, you agree your recording and first name go to the station, are checked by a speech-to-text service, and may be played on
        the air. Details in the privacy policy.
      </Text>

      {phase === "idle" || phase === "error" || phase === "denied" ? (
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="First name, optional"
          placeholderTextColor="rgba(183,199,206,0.6)"
          accessibilityLabel="Your first name"
          autoComplete="given-name"
          maxLength={24}
          style={styles.input}
        />
      ) : null}

      {phase === "recording" ? (
        <View style={styles.row}>
          <View style={styles.liveDot} />
          <Text style={styles.recText}>Recording… {left}s left</Text>
          <Btn label="Done" onPress={() => void finish()} />
        </View>
      ) : phase === "recorded" || phase === "sending" ? (
        <View style={styles.row}>
          <Btn label={previewStatus.playing ? "Pause" : "Listen back"} variant="outline" onPress={togglePreview} />
          <Btn label={phase === "sending" ? "Sending…" : "Send it"} onPress={() => void send()} disabled={phase === "sending"} />
          <Btn label="Redo" variant="ghost" onPress={reset} disabled={phase === "sending"} />
        </View>
      ) : phase === "sent" ? (
        <View>
          <Text style={styles.body}>
            {onAir ? "Got it! You're in line for the next host break." : "Got it, thanks for calling."}
          </Text>
          <Btn label="Call again" variant="outline" onPress={reset} />
        </View>
      ) : phase === "denied" ? (
        <View style={styles.row}>
          <Btn label="Open Settings" onPress={() => void Linking.openSettings()} />
          <Btn label="Try again" variant="outline" onPress={() => void start()} />
        </View>
      ) : (
        <Btn label="🎙  Record a call" onPress={() => void start()} />
      )}

      {message ? <Text style={styles.error}>{message}</Text> : null}
    </View>
  );
}

function Btn({
  label,
  onPress,
  disabled,
  variant = "solid",
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  variant?: "solid" | "outline" | "ghost";
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.btn,
        variant === "solid" && styles.btnSolid,
        variant === "outline" && styles.btnOutline,
        (pressed || disabled) && { opacity: 0.6 },
      ]}
    >
      <Text style={[styles.btnText, variant === "solid" && { color: COLORS.primaryForeground }]}>{label}</Text>
    </Pressable>
  );
}

// Keeps the unused import check honest on platforms where AudioModule is a no-op.
void AudioModule;

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.card,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 20,
    gap: 10,
  },
  kicker: { color: COLORS.primary, fontSize: 12, letterSpacing: 2 },
  title: { color: COLORS.foreground, fontSize: 24, fontWeight: "600" },
  body: { color: COLORS.muted, fontSize: 14, lineHeight: 20 },
  input: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: COLORS.foreground,
    fontSize: 16,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" },
  liveDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: COLORS.destructive },
  recText: { color: COLORS.foreground, fontSize: 16, flex: 1 },
  btn: { borderRadius: 999, paddingHorizontal: 20, height: 46, alignItems: "center", justifyContent: "center" },
  btnSolid: { backgroundColor: COLORS.primary },
  btnOutline: { borderWidth: 1, borderColor: COLORS.border },
  btnText: { color: COLORS.foreground, fontSize: 15, fontWeight: "600" },
  error: { color: COLORS.destructive, fontSize: 14 },
  fine: { color: "rgba(183,199,206,0.75)", fontSize: 12, lineHeight: 17 },
});
