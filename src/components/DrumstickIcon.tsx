import { Image } from 'expo-image';
import React from 'react';
import type { ImageStyle, StyleProp } from 'react-native';

export type DrumstickVariant = 'line' | 'glass';

const DRUMSTICK_OUTLINE = require('@/assets/icons/drumstick-line.png');
const DRUMSTICK_FILL = require('@/assets/icons/drumstick-line-fill.png');
const DRUMSTICK_COLOR_LINE = require('@/assets/icons/drumstick-color-line.png');
const DRUMSTICK_COLOR_GLASS = require('@/assets/icons/drumstick-color-glass.png');

export interface DrumstickIconProps {
  /** Icon size in pt */
  size?: number;
  /** Whether the chicken leg reaction is active / highlighted */
  active?: boolean;
  /** Tint color used for monochrome inactive/tinted mode */
  color?: string;
  /** When true, renders full-color artwork instead of monochrome tint */
  colored?: boolean;
  /** Artwork preset ('line' = Style 1 rounded native, 'glass' = Style 2 iOS 26 liquid glass) */
  variant?: DrumstickVariant;
  style?: StyleProp<ImageStyle>;
}

export function DrumstickIcon({
  size = 15,
  active = false,
  color,
  colored = false,
  variant = 'line',
  style,
}: DrumstickIconProps) {
  if (colored || active) {
    const source = variant === 'glass' ? DRUMSTICK_COLOR_GLASS : DRUMSTICK_COLOR_LINE;
    return (
      <Image source={source} style={[{ width: size, height: size }, style]} contentFit="contain" />
    );
  }

  return (
    <Image
      source={active ? DRUMSTICK_FILL : DRUMSTICK_OUTLINE}
      tintColor={color}
      style={[{ width: size, height: size }, style]}
      contentFit="contain"
    />
  );
}
