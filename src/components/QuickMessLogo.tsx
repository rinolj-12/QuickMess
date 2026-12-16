import React, { useId, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';
import { useAppTheme } from '../utils/ThemeContext';

interface QuickMessLogoProps {
  size?: number;
  /** Optional explicit hex override; never pass PlatformColor here. */
  accentHex?: string;
  /** Renders Option C's subtle radial accent glow softly behind the squircle. */
  showGlow?: boolean;
}

function normalizeHex(raw: string | undefined): string {
  const fallback = '#F97316';
  if (!raw || typeof raw !== 'string') return fallback;
  const clean = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return `#${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `#${clean}`;
  }
  return fallback;
}

function shiftHexBrightness(hex: string, delta: number): string {
  const clean = normalizeHex(hex).slice(1);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = clamp(Number.parseInt(clean.slice(0, 2), 16) + delta);
  const g = clamp(Number.parseInt(clean.slice(2, 4), 16) + delta);
  const b = clamp(Number.parseInt(clean.slice(4, 6), 16) + delta);
  const toHex = (v: number) => v.toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Reusable QuickMess white cloche-and-steam squircle logo.
 * Dynamically tints its background using `colors.accentFallbackHex` (plain hex, never PlatformColor).
 */
export function QuickMessLogo({
  size = 72,
  accentHex,
  showGlow = false,
}: QuickMessLogoProps) {
  const { colors, isDark } = useAppTheme();
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const bgGradId = `qmBg_${safeId}`;
  const glowGradId = `qmGlow_${safeId}`;

  const palette = useMemo(() => {
    const base = normalizeHex(accentHex ?? colors.accentFallbackHex);
    const isVeryLight =
      base.toLowerCase() === '#f5f5f7' || base.toLowerCase() === '#ffffff';
    return {
      base,
      top: isVeryLight ? '#FFFFFF' : shiftHexBrightness(base, 26),
      bottom: isVeryLight ? '#D4D4D8' : shiftHexBrightness(base, -26),
      fg: isVeryLight ? '#18181B' : '#FFFFFF',
      cutout: isVeryLight ? '#E4E4E7' : base,
    };
  }, [accentHex, colors.accentFallbackHex]);

  const glowSize = Math.round(size * 3.1);

  return (
    <View
      style={[
        styles.wrapper,
        {
          width: size,
          height: size,
        },
      ]}
    >
      {showGlow && (
        <View
          pointerEvents="none"
          style={[
            styles.glowWrap,
            {
              width: glowSize,
              height: glowSize,
              left: (size - glowSize) / 2,
              top: (size - glowSize) / 2,
            },
          ]}
        >
          <Svg width={glowSize} height={glowSize} viewBox="0 0 200 200">
            <Defs>
              <RadialGradient id={glowGradId} cx="50%" cy="50%" r="50%">
                <Stop
                  offset="0%"
                  stopColor={palette.base}
                  stopOpacity={isDark ? 0.24 : 0.2}
                />
                <Stop
                  offset="48%"
                  stopColor={palette.base}
                  stopOpacity={isDark ? 0.08 : 0.06}
                />
                <Stop offset="100%" stopColor={palette.base} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Circle cx={100} cy={100} r={100} fill={`url(#${glowGradId})`} />
          </Svg>
        </View>
      )}

      <Svg width={size} height={size} viewBox="0 0 120 120">
        <Defs>
          <LinearGradient id={bgGradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor={palette.top} />
            <Stop offset="55%" stopColor={palette.base} />
            <Stop offset="100%" stopColor={palette.bottom} />
          </LinearGradient>
        </Defs>

        <Rect width={120} height={120} rx={28} fill={`url(#${bgGradId})`} />

        {/* Steam curls */}
        <G
          fill="none"
          stroke={palette.fg}
          strokeWidth={4.4}
          strokeLinecap="round"
        >
          <Path d="M31 48c-4.5-4.5-4.5-9 0-13.5s4.5-8 0-11" />
          <Path d="M41 42c-4-4-4-8 0-12s4-7 0-10" opacity={0.92} />
          <Path d="M79 42c-4-4-4-8 0-12s4-7 0-10" opacity={0.92} />
          <Path d="M89 48c-4.5-4.5-4.5-9 0-13.5s4.5-8 0-11" />
        </G>

        {/* Cloche top knob */}
        <Circle cx={60} cy={41.5} r={7.5} fill={palette.fg} />

        {/* Cloche dome */}
        <Path
          d="M25 81 C25 60 40.5 49 60 49 C79.5 49 95 60 95 81 Z"
          fill={palette.fg}
        />

        {/* Dome specular highlight cutouts */}
        <Path
          d="M68 57.5 C76 61.5 82 68 84 75.5"
          fill="none"
          stroke={palette.cutout}
          strokeWidth={4}
          strokeLinecap="round"
          opacity={0.88}
        />
        <Line
          x1={27}
          y1={74.5}
          x2={54}
          y2={74.5}
          stroke={palette.cutout}
          strokeWidth={3.4}
          strokeLinecap="round"
          opacity={0.82}
        />

        {/* Base platter */}
        <Rect x={18} y={85} width={84} height={9.5} rx={4.75} fill={palette.fg} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  glowWrap: {
    position: 'absolute',
    pointerEvents: 'none',
  },
});
