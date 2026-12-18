import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { SwingState } from '../golf-types';

interface Props {
  swing: SwingState;
  putting: boolean;
  puttingMarker: number | null;
}

export function SwingMeter({ swing, putting, puttingMarker }: Props) {
  const active = putting ? puttingMarker !== null : swing.phase !== 'ready' && swing.phase !== 'complete';
  const marker = putting ? (puttingMarker ?? 1) : swing.markerPosition;
  const phaseLabel = putting
    ? active ? 'PUTTING POWER' : 'TAP A TO START PUTT'
    : swing.phase === 'backswing'
      ? 'BACKSWING · SET POWER'
      : swing.phase === 'downswing'
        ? 'DOWNSWING · TIME THE HIT'
        : swing.phase === 'complete'
          ? 'SHOT LOCKED'
          : 'TAP A TO START SWING';

  return (
    <View style={styles.wrap}>
      <View style={styles.labelRow}>
        <Text style={styles.label}>SWING METER</Text>
        <Text style={styles.phase}>{phaseLabel}</Text>
      </View>
      <View style={styles.track}>
        <View style={styles.trackHighlight} />
        {!putting ? <View style={styles.whiteLine} /> : null}
        {active ? (
          <View style={[styles.marker, { left: `${Math.max(0, Math.min(1, marker)) * 100}%` }]} />
        ) : null}
      </View>
      <View style={styles.scaleRow}>
        <Text style={styles.scaleText}>POWER</Text>
        <Text style={styles.scaleText}>{putting ? 'ROLL' : 'TIMING'}</Text>
        <Text style={styles.scaleText}>IMPACT</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 5 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  label: { color: '#f4e8a5', fontSize: 10, letterSpacing: 1.1, fontWeight: '900' },
  phase: { color: '#8ee7f8', fontSize: 9, fontWeight: '900' },
  track: {
    height: 18,
    backgroundColor: '#111923',
    borderWidth: 2,
    borderColor: '#547b8c',
    overflow: 'hidden',
  },
  trackHighlight: {
    position: 'absolute', left: 0, top: 0, bottom: 0, width: '100%',
    backgroundColor: '#247cbd', opacity: 0.52,
  },
  whiteLine: {
    position: 'absolute', top: 0, bottom: 0, left: '68%', width: 2,
    backgroundColor: '#fff4ba',
  },
  marker: {
    position: 'absolute', top: -2, bottom: -2, width: 4, marginLeft: -2,
    backgroundColor: '#f04436', borderWidth: 1, borderColor: '#ffe5a3',
  },
  scaleRow: { flexDirection: 'row', justifyContent: 'space-between' },
  scaleText: { color: '#8a9ca5', fontSize: 8, fontWeight: '800', letterSpacing: 0.6 },
});
