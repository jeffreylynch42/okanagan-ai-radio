import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { fetchVote, sendVote, type Vote } from "../api";
import { COLORS } from "../config";

/** Thumbs up or down on the song that's on now. One vote per device per song; tap again to take it back. */
export function SongVote({ trackId }: { trackId: string }) {
  const [vote, setVote] = useState<Vote>(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setVote(0);
    setNote(null);
    fetchVote(trackId)
      .then((saved) => {
        if (!cancelled) setVote(saved);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [trackId]);

  async function send(next: Vote) {
    if (busy) return;
    const previous = vote;
    const applied: Vote = next === previous ? 0 : next;
    setVote(applied);
    setBusy(true);
    setNote(null);
    try {
      setVote(await sendVote(trackId, applied));
      if (applied !== 0) setNote(applied === 1 ? "Thanks! The station plays liked songs a bit more." : "Got it. Thanks for the honest ear.");
    } catch (reason) {
      setVote(previous);
      setNote(reason instanceof Error ? reason.message : "That vote didn't go through.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>Like this song?</Text>
      <View style={styles.row}>
        <Thumb up active={vote === 1} disabled={busy} onPress={() => void send(1)} />
        <Thumb up={false} active={vote === -1} disabled={busy} onPress={() => void send(-1)} />
      </View>
      {note ? <Text style={styles.note}>{note}</Text> : null}
    </View>
  );
}

function Thumb({ up, active, disabled, onPress }: { up: boolean; active: boolean; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={up ? "Like this song" : "Dislike this song"}
      accessibilityState={{ selected: active, disabled }}
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      style={({ pressed }) => [styles.thumb, active && styles.thumbActive, pressed && { opacity: 0.7 }]}
    >
      <Text allowFontScaling={false} style={styles.thumbGlyph}>
        {up ? "👍" : "👎"}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 14 },
  label: { color: COLORS.muted, fontSize: 13, marginBottom: 8 },
  row: { flexDirection: "row", gap: 12 },
  thumb: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: "center",
    justifyContent: "center",
  },
  thumbActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  thumbGlyph: { fontSize: 24 },
  note: { color: COLORS.muted, fontSize: 13, marginTop: 8 },
});
