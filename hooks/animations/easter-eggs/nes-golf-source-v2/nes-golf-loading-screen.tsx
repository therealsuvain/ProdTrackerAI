import React, { memo, useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, Text, View } from "react-native";

import { DIFFICULTY_PRESETS, NES_PALETTE } from "./nes-golf-types";
import type { SavedNesGolfRound } from "./nes-golf-storage";

export type NesGolfLoadingScreenProps = {
  progress: number; // 0..100
  label: string;
  width: number;
  height: number;
  savedRound: SavedNesGolfRound | null;
};

const SEGMENT_COUNT = 20;

export const NesGolfLoadingScreen = memo(function NesGolfLoadingScreen({
  progress,
  label,
  savedRound,
}: NesGolfLoadingScreenProps) {
  const arcAnim = useRef(new Animated.Value(0)).current;
  const flagAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const ballLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(arcAnim, {
          toValue: 1,
          duration: 1050,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.delay(240),
        Animated.timing(arcAnim, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ]),
    );

    const flagLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(flagAnim, {
          toValue: 1,
          duration: 320,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
        Animated.timing(flagAnim, {
          toValue: 0,
          duration: 320,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
      ]),
    );

    ballLoop.start();
    flagLoop.start();
    return () => {
      ballLoop.stop();
      flagLoop.stop();
    };
  }, [arcAnim, flagAnim]);

  const ballTranslateX = arcAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 152],
  });
  const ballTranslateY = arcAnim.interpolate({
    inputRange: [0, 0.25, 0.5, 0.78, 0.9, 1],
    outputRange: [0, -28, -36, -12, -4, 2],
  });
  const ballOpacity = arcAnim.interpolate({
    inputRange: [0, 0.9, 1],
    outputRange: [1, 1, 0],
  });

  const flagTailShift = flagAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 2.5],
  });

  const filledSegments = Math.round(
    (Math.max(0, Math.min(100, progress)) / 100) * SEGMENT_COUNT,
  );

  return (
    <View style={styles.container}>
      <View style={styles.frame}>
        <Text style={styles.edition}>1984 CLASSIC EDITION</Text>
        <Text style={styles.logo}>GOLF</Text>
        <Text style={styles.subLogo}>18 HOLES · PAR 72 CHAMPIONSHIP</Text>

        {/* Retro 8-bit sky + fairway + cup + arcing pixel golf ball diorama */}
        <View style={styles.diorama}>
          <View style={styles.skyLayer}>
            <View style={styles.distantHillLeft} />
            <View style={styles.distantHillRight} />

            {/* Waving red pin flagstick */}
            <View style={styles.flagWrap}>
              <View style={styles.flagPole} />
              <View style={styles.flagCloth} />
              <Animated.View
                style={[
                  styles.flagTail,
                  { transform: [{ translateY: flagTailShift }] },
                ]}
              />
            </View>
          </View>

          <View style={styles.turfLayer}>
            <View style={styles.teePatch} />
            <View style={styles.greenPatch}>
              <View style={styles.cupHole} />
            </View>

            {/* Pixel golf ball flying from tee to cup */}
            <Animated.View
              style={[
                styles.pixelBall,
                {
                  opacity: ballOpacity,
                  transform: [
                    { translateX: ballTranslateX },
                    { translateY: ballTranslateY },
                  ],
                },
              ]}
            />
          </View>
        </View>

        {/* Segmented NES progress bar */}
        <View style={styles.progressSection}>
          <View style={styles.progressHeader}>
            <Text style={styles.stepLabel} numberOfLines={1}>
              {label.toUpperCase()}
            </Text>
            <Text style={styles.pctText}>{Math.min(100, Math.max(0, progress))}%</Text>
          </View>

          <View style={styles.meterTrack}>
            {Array.from({ length: SEGMENT_COUNT }, (_, idx) => {
              const filled = idx < filledSegments;
              const isGold = idx >= SEGMENT_COUNT - 3;
              return (
                <View
                  key={idx}
                  style={[
                    styles.meterTick,
                    filled
                      ? isGold
                        ? styles.meterTickGold
                        : styles.meterTickFilled
                      : styles.meterTickEmpty,
                  ]}
                />
              );
            })}
          </View>
        </View>

        {savedRound ? (
          <View style={styles.savedBadge}>
            <Text style={styles.savedBadgeText}>
              SAVED ROUND FOUND · H{savedRound.holeNumber} ·{" "}
              {DIFFICULTY_PRESETS[savedRound.difficulty].shortLabel}
            </Text>
          </View>
        ) : (
          <Text style={styles.footerTip}>
            3-CLICK SWING · 14 CLUBS · DYNAMIC WIND
          </Text>
        )}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: NES_PALETTE.black,
    justifyContent: "center",
    padding: 16,
  },
  frame: {
    backgroundColor: "#040A12",
    borderWidth: 3,
    borderColor: NES_PALETTE.hudBorder,
    borderRadius: 8,
    paddingHorizontal: 18,
    paddingVertical: 22,
    alignItems: "center",
    gap: 12,
  },
  edition: {
    color: NES_PALETTE.hudBorder,
    fontFamily: "monospace",
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 2.2,
  },
  logo: {
    color: NES_PALETTE.fairway,
    fontFamily: "monospace",
    fontSize: 48,
    fontWeight: "900",
    letterSpacing: 8,
    textShadowColor: "#005800",
    textShadowOffset: { width: 3, height: 3 },
    textShadowRadius: 0,
  },
  subLogo: {
    color: NES_PALETTE.hudAccent,
    fontFamily: "monospace",
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 1.4,
  },
  diorama: {
    width: 220,
    height: 92,
    borderWidth: 2,
    borderColor: NES_PALETTE.hudBorder,
    backgroundColor: NES_PALETTE.sky,
    overflow: "hidden",
    marginVertical: 6,
  },
  skyLayer: {
    height: 62,
    backgroundColor: NES_PALETTE.sky,
    position: "relative",
  },
  distantHillLeft: {
    position: "absolute",
    left: 10,
    bottom: 0,
    width: 58,
    height: 16,
    backgroundColor: NES_PALETTE.greenDark,
  },
  distantHillRight: {
    position: "absolute",
    right: 48,
    bottom: 0,
    width: 44,
    height: 12,
    backgroundColor: NES_PALETTE.greenDark,
  },
  flagWrap: {
    position: "absolute",
    right: 34,
    bottom: -4,
    width: 18,
    height: 30,
  },
  flagPole: {
    position: "absolute",
    left: 2,
    bottom: 0,
    width: 2,
    height: 28,
    backgroundColor: NES_PALETTE.flagPole,
  },
  flagCloth: {
    position: "absolute",
    left: 4,
    top: 2,
    width: 8,
    height: 6,
    backgroundColor: NES_PALETTE.flagRed,
  },
  flagTail: {
    position: "absolute",
    left: 10,
    top: 3,
    width: 6,
    height: 4,
    backgroundColor: NES_PALETTE.flagRed,
  },
  turfLayer: {
    flex: 1,
    backgroundColor: NES_PALETTE.fairway,
    position: "relative",
  },
  teePatch: {
    position: "absolute",
    left: 16,
    top: 8,
    width: 22,
    height: 8,
    backgroundColor: NES_PALETTE.tee,
  },
  greenPatch: {
    position: "absolute",
    right: 16,
    top: 4,
    width: 52,
    height: 18,
    borderRadius: 6,
    backgroundColor: NES_PALETTE.green,
    alignItems: "center",
    justifyContent: "center",
  },
  cupHole: {
    width: 8,
    height: 5,
    borderRadius: 3,
    backgroundColor: NES_PALETTE.cupDark,
    borderWidth: 1,
    borderColor: NES_PALETTE.hudText,
  },
  pixelBall: {
    position: "absolute",
    left: 24,
    top: 8,
    width: 6,
    height: 6,
    backgroundColor: NES_PALETTE.ballWhite,
    borderWidth: 1,
    borderColor: NES_PALETTE.black,
  },
  progressSection: {
    width: "100%",
    gap: 6,
    marginTop: 4,
  },
  progressHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  stepLabel: {
    color: "#A8D8F8",
    fontFamily: "monospace",
    fontSize: 10,
    fontWeight: "700",
    flex: 1,
  },
  pctText: {
    color: NES_PALETTE.hudAccent,
    fontFamily: "monospace",
    fontSize: 11,
    fontWeight: "800",
  },
  meterTrack: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: NES_PALETTE.black,
    borderWidth: 1.5,
    borderColor: NES_PALETTE.hudBorder,
    padding: 4,
    height: 22,
  },
  meterTick: {
    flex: 1,
    height: "100%",
  },
  meterTickEmpty: {
    backgroundColor: "#102030",
  },
  meterTickFilled: {
    backgroundColor: NES_PALETTE.hudBorder,
  },
  meterTickGold: {
    backgroundColor: NES_PALETTE.meterPower,
  },
  savedBadge: {
    marginTop: 2,
    borderWidth: 1.5,
    borderColor: NES_PALETTE.meterPinHint,
    backgroundColor: "#0B2418",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 4,
  },
  savedBadgeText: {
    color: NES_PALETTE.meterPinHint,
    fontFamily: "monospace",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.6,
  },
  footerTip: {
    color: "#7FA8C8",
    fontFamily: "monospace",
    fontSize: 9,
    fontWeight: "700",
    letterSpacing: 1,
    marginTop: 2,
  },
});
