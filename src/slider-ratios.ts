/** The two custom properties a capsule skin reads to extend its ends. */
export type SliderRatioStyle = {
  '--slider-ratio-from': number;
  '--slider-ratio-to': number;
};

/**
 * Radix anchors the range on the track's start edge and sizes it by the raw value
 * percent, so a capsule theme needs both ends as ratios: the start mirrors Radix's
 * `offsetStart` (0 for a single thumb, otherwise the first thumb's ratio) and the end
 * is the last thumb's ratio.
 */
export function sliderRatios(values: readonly number[], min: number, max: number): SliderRatioStyle {
  const span = max - min;
  const clampRatio = (value: number) => (span > 0 ? Math.min(1, Math.max(0, (value - min) / span)) : 0);
  return {
    '--slider-ratio-from': values.length > 1 ? clampRatio(values[0] ?? min) : 0,
    '--slider-ratio-to': clampRatio(values[values.length - 1] ?? min),
  };
}
