import React, { useEffect, useRef, useState } from "react";
import { Animated, Image, StyleSheet, View } from "react-native";
import type { LayoutChangeEvent } from "react-native";
import {
  getHoleOneMapHeading,
  type HolePosition,
  type MapPoint,
} from "../simulation/hole-one";

export interface GolfFlightAnimation {
  id: number;
  from: MapPoint;
  to: MapPoint;
  durationMs: number;
  arcHeightPx: number;
}

interface Props {
  ballPosition: MapPoint;
  ballWorldPosition: HolePosition;
  aimDegrees: number;
  flight: GolfFlightAnimation | null;
  onFlightComplete: (id: number) => void;
}

const VIRTUAL_WIDTH = 256;
const VIRTUAL_HEIGHT = 224;

export function NesGolfCourseCanvas({
  ballPosition,
  ballWorldPosition,
  aimDegrees,
  flight,
  onFlightComplete,
}: Props) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const progress = useRef(new Animated.Value(0)).current;
  const scaleX = size.width / VIRTUAL_WIDTH;
  const scaleY = size.height / VIRTUAL_HEIGHT;
  const aimRotation = getHoleOneMapHeading(ballWorldPosition) + aimDegrees;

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
    animation.start(({ finished }) => {
      if (finished) onFlightComplete(flight.id);
    });
    return () => animation.stop();
  }, [flight?.id, flight?.durationMs, progress, onFlightComplete]);

  const ballLeft = ballPosition.x * scaleX - 2 * scaleX;
  const ballTop = ballPosition.y * scaleY - 2 * scaleY;
  const golferLeft = ballPosition.x * scaleX - 6 * scaleX;
  const golferTop = ballPosition.y * scaleY - 16 * scaleY;

  const animatedX = flight
    ? progress.interpolate({
        inputRange: [0, 1],
        outputRange: [
          flight.from.x * scaleX - 2 * scaleX,
          flight.to.x * scaleX - 2 * scaleX,
        ],
      })
    : 0;
  const animatedY = flight
    ? progress.interpolate({
        inputRange: [0, 0.25, 0.5, 0.75, 1],
        outputRange: [
          flight.from.y * scaleY - 2 * scaleY,
          (flight.from.y + (flight.to.y - flight.from.y) * 0.25) * scaleY -
            flight.arcHeightPx * scaleY * 0.72,
          (flight.from.y + (flight.to.y - flight.from.y) * 0.5) * scaleY -
            flight.arcHeightPx * scaleY,
          (flight.from.y + (flight.to.y - flight.from.y) * 0.75) * scaleY -
            flight.arcHeightPx * scaleY * 0.72,
          flight.to.y * scaleY - 2 * scaleY,
        ],
      })
    : 0;

  return (
    <View onLayout={handleLayout} style={styles.frame}>
      <Image
        source={require("../../assets/hole-01-course3x.png")}
        resizeMode="stretch"
        style={StyleSheet.absoluteFillObject}
      />

      {size.width > 0 && !flight ? (
        <>
          <View
            pointerEvents="none"
            style={[
              styles.aimIndicator,
              {
                left: ballPosition.x * scaleX - 1 * scaleX,
                top: ballPosition.y * scaleY - 15 * scaleY,
                width: 2 * scaleX,
                height: 13 * scaleY,
                transform: [{ rotate: `${aimRotation}deg` }],
              },
            ]}
          />
          <Image
            source={require("../../assets/golfer.png")}
            resizeMode="stretch"
            style={{
              position: "absolute",
              left: golferLeft,
              top: golferTop,
              width: 12 * scaleX,
              height: 18 * scaleY,
            }}
          />
          <View
            style={[
              styles.ball,
              {
                left: ballLeft,
                top: ballTop,
                width: 4 * scaleX,
                height: 4 * scaleY,
              },
            ]}
          />
        </>
      ) : null}

      {flight && size.width > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.flightBall,
            {
              width: 4 * scaleX,
              height: 4 * scaleY,
              transform: [{ translateX: animatedX }, { translateY: animatedY }],
            },
          ]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: "50%",
    height: "100%",
    overflow: "hidden",
    backgroundColor: "#164f1c",
    borderWidth: 3,
    borderColor: "#5a8291",
  },
  aimIndicator: {
    position: "absolute",
    width: 2,
    backgroundColor: "#f5f1c8",
    opacity: 0.9,
  },
  ball: {
    position: "absolute",
    backgroundColor: "#fffbe3",
    borderWidth: 1,
    borderColor: "#17201b",
    zIndex: 5,
  },
  flightBall: {
    position: "absolute",
    left: 0,
    top: 0,
    backgroundColor: "#fffbe3",
    borderWidth: 1,
    borderColor: "#17201b",
    zIndex: 10,
  },
});
