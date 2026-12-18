import React, { useEffect, useRef, useState } from "react";
import { Animated, Image, StyleSheet, Text, View } from "react-native";
import type { LayoutChangeEvent } from "react-native";

export interface GolfShotViewFlight {
  id: number;
  durationMs: number;
  isPutt: boolean;
  curve?: "straight" | "slice" | "hook";
}

interface Props {
  strokes: number;
  score: string;
  flight: GolfShotViewFlight | null;
}

export function ShotView({ strokes, score, flight }: Props) {
  const progress = useRef(new Animated.Value(0)).current;
  const [size, setSize] = useState({ width: 0, height: 0 });
  const scaleX = size.width / 128;
  const scaleY = size.height / 224;
  const handleLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize({ width, height });
  };

  useEffect(() => {
    if (!flight) {
      progress.setValue(0);
      return;
    }
    progress.setValue(0);
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: flight.durationMs,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [flight?.id, flight?.durationMs, progress]);

  const ballX = flight?.isPutt
    ? 72
    : flight?.curve === "slice"
      ? 105
      : flight?.curve === "hook"
        ? 43
        : 80;
  const ballY = flight?.isPutt ? 188 : 79;
  const x = flight
    ? progress.interpolate({
        inputRange: [0, 1],
        outputRange: [
          size.width * 0.52 - 2 * scaleX,
          ballX * scaleX - 2 * scaleX,
        ],
      })
    : size.width * 0.52 - 2 * scaleX;
  const y = flight
    ? progress.interpolate({
        inputRange: [0, 0.35, 0.7, 1],
        outputRange: [
          192 * scaleY,
          (flight.isPutt ? 186 : 112) * scaleY,
          (flight.isPutt ? 184 : 72) * scaleY,
          ballY * scaleY,
        ],
      })
    : 192 * scaleY;

  return (
    <View onLayout={handleLayout} style={styles.panel}>
      <Image
        source={require("../../assets/shot-view-background3x.png")}
        resizeMode="stretch"
        style={StyleSheet.absoluteFillObject}
      />
      <View style={styles.scoreboard}>
        <Text style={styles.scoreboardHeading}>SHOT SCORE</Text>
        <View style={styles.scoreboardRule} />
        <Text style={styles.scoreboardValues}>
          {strokes || "—"} · 0 {score}
        </Text>
      </View>
      <Image
        source={require("../../assets/golfer.png")}
        resizeMode="stretch"
        style={styles.golfer}
      />
      {flight ? (
        <Animated.View
          style={[
            styles.flightBall,
            {
              width: 4 * scaleX,
              height: 4 * scaleY,
              transform: [{ translateX: x }, { translateY: y }],
            },
          ]}
        />
      ) : (
        <View
          style={[
            styles.ball,
            {
              left: size.width * 0.52 - 2 * scaleX,
              top: size.height * 0.85 - 2 * scaleY,
              width: 4 * scaleX,
              height: 4 * scaleY,
            },
          ]}
        />
      )}
      <View style={styles.shotViewBottomLine} />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    width: "50%",
    height: "100%",
    overflow: "hidden",
    backgroundColor: "#050607",
    borderWidth: 2,
    borderColor: "#326b91",
  },
  scoreboard: {
    position: "absolute",
    left: "7%",
    right: "7%",
    top: "4%",
    height: "17%",
    justifyContent: "space-between",
    paddingTop: "2%",
    zIndex: 2,
  },
  scoreboardHeading: {
    color: "#f0f0e8",
    fontSize: 9,
    fontWeight: "900",
    letterSpacing: 0.7,
    fontFamily: "monospace",
  },
  scoreboardRule: { height: 2, backgroundColor: "#3d779f", marginVertical: 2 },
  scoreboardValues: {
    color: "#f0f0e8",
    fontSize: 9,
    fontWeight: "900",
    letterSpacing: 0.7,
    fontFamily: "monospace",
  },
  golfer: {
    position: "absolute",
    width: "16%",
    height: "13%",
    left: "37%",
    top: "73%",
  },
  ball: {
    position: "absolute",
    backgroundColor: "#fffbe3",
    borderWidth: 1,
    borderColor: "#182019",
  },
  flightBall: {
    position: "absolute",
    left: 0,
    top: 0,
    backgroundColor: "#fffbe3",
    borderWidth: 1,
    borderColor: "#182019",
    zIndex: 4,
  },
  shotViewBottomLine: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 2,
    backgroundColor: "#326b91",
  },
});
