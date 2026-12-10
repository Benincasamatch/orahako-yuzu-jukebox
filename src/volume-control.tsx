import { Input, cn } from '@orahako/ui-primitives';
import { useState } from 'react';
import { Slider } from './slider';
import { parseVolumePercent } from './volume-percent';

type VolumeControlProps = {
  /** Volume in 0–1, the unit the controller's `setVolume` takes. */
  value: number;
  onChange: (value: number) => void;
  label: string;
  disabled?: boolean;
  className?: string;
  sliderClassName?: string;
};

/**
 * Volume slider plus the percent as an editable box. The typed text only takes effect on Enter; blur and Esc discard it, so neither the slider
 * nor the real volume moves while you are still typing.
 */
export function VolumeControl({ value, onChange, label, disabled, className, sliderClassName = 'flex-1' }: VolumeControlProps) {
  const percent = Math.round(value * 100);
  const [draft, setDraft] = useState<string | null>(null);

  const commit = (text: string) => {
    const parsed = parseVolumePercent(text);
    if (parsed !== null) onChange(parsed / 100);
    setDraft(null);
  };

  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <div className={cn('flex min-w-0 items-center', sliderClassName)}>
        <Slider
          className="yuzu-progress-slider w-full"
          value={[percent]}
          max={100}
          step={1}
          disabled={disabled}
          aria-label={label}
          onValueChange={(values) => {
            if (values[0] !== undefined) onChange(values[0] / 100);
          }}
        />
      </div>
      <Input
        className="h-8 px-1.5 text-center tabular-nums"
        style={{ width: '3.5rem', flex: 'none' }}
        inputMode="numeric"
        aria-label={label}
        title={label}
        disabled={disabled}
        value={draft ?? String(percent)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft !== null) commit(draft);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            commit(event.currentTarget.value);
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            setDraft(null);
          }
        }}
      />
    </div>
  );
}
