import { Slider as PrimitivesSlider } from '@orahako/ui-primitives';
import type { ComponentProps, CSSProperties } from 'react';
import { sliderRatios } from './slider-ratios';

/**
 * The MIUIX capsule skin sizes its ends from `--slider-ratio-from/-to`, and the 0.3.2
 * runtime this plugin ships against never publishes them: without them the fill keeps
 * Radix's raw value percent while the key point is inset half a track thickness, so the
 * fill runs past the thumb at the ends and stops short of it at 0. Publishing them here
 * keeps the plugin's sliders correct on either runtime.
 */
export function Slider({ value, defaultValue, min = 0, max = 100, style, ...props }: ComponentProps<typeof PrimitivesSlider>) {
  const values = Array.isArray(value) ? value : Array.isArray(defaultValue) ? defaultValue : [min];
  return (
    <PrimitivesSlider
      {...props}
      value={value}
      defaultValue={defaultValue}
      min={min}
      max={max}
      style={{ ...sliderRatios(values, min, max), ...style } as CSSProperties}
    />
  );
}
