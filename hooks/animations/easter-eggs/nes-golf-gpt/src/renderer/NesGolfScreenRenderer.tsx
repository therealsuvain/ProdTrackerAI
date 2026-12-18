import React from "react";
import { StyleSheet, View } from "react-native";
import type { HolePosition, MapPoint } from "../simulation/hole-one";
import type { GolfFlightAnimation } from "./NesGolfCourseCanvas";
import { NesGolfCourseCanvas } from "./NesGolfCourseCanvas";
import { ShotView, type GolfShotViewFlight } from "./ShotView";

interface Props {
  ballPosition: MapPoint;
  ballWorldPosition: HolePosition;
  aimDegrees: number;
  strokes: number;
  score: string;
  flight: (GolfFlightAnimation & GolfShotViewFlight) | null;
  onFlightComplete: (id: number) => void;
}

/** Authentic split presentation: golfer/score view on the left, course map on the right. */
export function NesGolfScreenRenderer({
  ballPosition,
  ballWorldPosition,
  aimDegrees,
  strokes,
  score,
  flight,
  onFlightComplete,
}: Props) {
  return (
    <View style={styles.screen}>
      <ShotView strokes={strokes} score={score} flight={flight} />
      <NesGolfCourseCanvas
        ballPosition={ballPosition}
        ballWorldPosition={ballWorldPosition}
        aimDegrees={aimDegrees}
        flight={flight}
        onFlightComplete={onFlightComplete}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    width: "100%",
    minHeight: 0,
    flexDirection: "row",
    overflow: "hidden",
    backgroundColor: "#050607",
    borderWidth: 2,
    borderColor: "#5584a0",
  },
});
