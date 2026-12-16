import { StatusBar } from "expo-status-bar";
import { Image } from "expo-image";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { topicLabel, type NowSegment } from "./src/api";
import { CallIn } from "./src/components/CallIn";
import { SongVote } from "./src/components/SongVote";
import { COLORS, PRIVACY_URL, STATION_NAME } from "./src/config";
import { useNow } from "./src/useNow";
import { useRadio } from "./src/useRadio";

const logo = require("./assets/logo.jpg");

/** What the station is on: a song title or the host segment's title. Never who made the song. */
function onAirTitle(segment: NowSegment | null | undefined) {
  if (!segment) return "";
  if (segment.kind === "music" && segment.track?.title) return segment.track.title;
  return segment.title;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Station />
    </SafeAreaProvider>
  );
}

function Station() {
  const [listening, setListening] = useState(false);
  const { now: state, offline } = useNow(listening);
  const seg = state?.segment ?? null;
  const shownTitle = onAirTitle(seg);
  const radio = useRadio(shownTitle);
  useEffect(() => setListening(radio.on), [radio.on]);
  // Fallback songs are station filler with no vote; only library songs take thumbs.
  const trackId = seg?.kind === "music" && seg.track?.origin === "library" ? seg.track.trackId : undefined;
  const listeners = state?.listeners ?? 0;

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.header}>
          <Image source={logo} style={styles.logo} contentFit="cover" accessibilityLabel="Okanagan Radio: sunset over the lake and vineyards" />
          <View style={{ flex: 1 }}>
            <Text style={styles.kicker}>KELOWNA · OKANAGAN</Text>
            <Text style={styles.h1}>{STATION_NAME}</Text>
            <Text style={styles.tagline}>Smooth country, live around the clock. Everyone hears the same song at the same moment.</Text>
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.statusRow}>
            <View style={[styles.dot, radio.on && !radio.connecting ? { backgroundColor: COLORS.primary } : null]} />
            <Text style={styles.status}>
              {radio.connecting ? "TUNING IN" : radio.on ? "LIVE" : seg ? "ON THE AIR" : offline ? "OFFLINE" : "READY"}
            </Text>
            <Text style={styles.listeners} accessibilityLabel={`${listeners} listening now`}>
              🎧 {listeners} listening
            </Text>
          </View>

          <View style={styles.playerRow}>
            <PlayButton on={radio.on} connecting={radio.connecting} onPress={radio.on ? radio.stop : radio.play} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.topic}>{seg ? topicLabel(seg.topic).toUpperCase() : "LIVE FROM KELOWNA"}</Text>
              <Text style={styles.title} numberOfLines={3} accessibilityLiveRegion="polite">
                {shownTitle || (offline ? "Can't reach the station" : "Tuning in…")}
              </Text>
              {state?.hostName ? <Text style={styles.host}>Hosted by {state.hostName}</Text> : null}
            </View>
          </View>

          {radio.error ? <Text style={styles.error}>{radio.error}</Text> : null}
          {trackId ? <SongVote trackId={trackId} /> : null}
        </View>

        {state?.upNext?.length ? (
          <View style={styles.card}>
            <Text style={styles.kickerSmall}>COMING UP</Text>
            {state.upNext.slice(0, 3).map((item, index) => (
              <View key={`${item.title}-${index}`} style={styles.upNextRow}>
                <Text style={styles.upNextTopic}>{topicLabel(item.topic)}</Text>
                <Text style={styles.upNextTitle} numberOfLines={1}>
                  {item.title}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        <CallIn radio={radio} />

        <Pressable onPress={() => void Linking.openURL(PRIVACY_URL)} accessibilityRole="link">
          <Text style={styles.footer}>Privacy policy</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

function PlayButton({ on, connecting, onPress }: { on: boolean; connecting: boolean; onPress: () => void }) {
  const pulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!on || connecting) {
      pulse.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1.06, duration: 900, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 900, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [on, connecting, pulse]);

  return (
    <Animated.View style={{ transform: [{ scale: pulse }] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={on ? "Stop listening" : "Tune in to the station"}
        onPress={onPress}
        style={({ pressed }) => [styles.play, pressed && { opacity: 0.8 }]}
      >
        {connecting ? (
          <ActivityIndicator color={COLORS.primaryForeground} size="large" />
        ) : (
          <Text style={styles.playGlyph} allowFontScaling={false}>
            {on ? "❚❚" : "▶"}
          </Text>
        )}
        <Text style={styles.playLabel}>{on ? "Stop" : "Tune in"}</Text>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  scroll: { padding: 18, gap: 18, paddingBottom: 48 },
  header: { flexDirection: "row", gap: 14, alignItems: "center" },
  logo: { width: 84, height: 84, borderRadius: 20 },
  kicker: { color: COLORS.primary, fontSize: 11, letterSpacing: 2.5, fontWeight: "600" },
  kickerSmall: { color: COLORS.primary, fontSize: 12, letterSpacing: 2, marginBottom: 6 },
  h1: { color: COLORS.foreground, fontSize: 32, fontWeight: "700", fontFamily: "Georgia" },
  tagline: { color: COLORS.muted, fontSize: 13, lineHeight: 18, marginTop: 4 },
  card: {
    backgroundColor: COLORS.card,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 20,
  },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 18 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: "rgba(255,255,255,0.3)" },
  status: { color: COLORS.muted, fontSize: 12, letterSpacing: 2, flex: 1 },
  listeners: { color: COLORS.muted, fontSize: 13 },
  playerRow: { flexDirection: "row", alignItems: "center", gap: 18 },
  play: {
    width: 116,
    height: 116,
    borderRadius: 58,
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.4,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  playGlyph: { color: COLORS.primaryForeground, fontSize: 34, lineHeight: 40 },
  playLabel: { color: COLORS.primaryForeground, fontSize: 14, fontWeight: "700", marginTop: 2 },
  topic: { color: COLORS.primary, fontSize: 12, letterSpacing: 1.6 },
  title: { color: COLORS.foreground, fontSize: 24, fontWeight: "600", fontFamily: "Georgia", marginTop: 4 },
  host: { color: COLORS.muted, fontSize: 13, marginTop: 6 },
  error: { color: COLORS.destructive, fontSize: 14, marginTop: 12 },
  upNextRow: { paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: COLORS.border },
  upNextTopic: { color: COLORS.muted, fontSize: 12 },
  upNextTitle: { color: COLORS.foreground, fontSize: 16 },
  footer: { color: COLORS.muted, fontSize: 13, textAlign: "center", textDecorationLine: "underline" },
});
