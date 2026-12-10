import { Button, Input } from '@orahako/ui-primitives';
import { useEffect, useState } from 'react';
import { Slider } from './slider';
import { clampPlaybackOffsetMs, PLAYBACK_OFFSET_MS } from './store';

const NUDGE_STEP_MS = 50;

type PlaybackOffsetControlProps = {
  value: number;
  onChange: (value: number) => void;
  label: string;
};

/** Slider changes are preview-only until release, avoiding a seek per drag event. */
export function PlaybackOffsetControl({ value, onChange, label }: PlaybackOffsetControlProps) {
  const [draft, setDraft] = useState(value);
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    setDraft(value);
    setText(null);
  }, [value]);

  const commit = (next: number) => {
    const clamped = clampPlaybackOffsetMs(next);
    setDraft(clamped);
    setText(null);
    if (clamped !== value) onChange(clamped);
  };

  const commitText = (raw: string | null) => {
    if (raw === null) return;
    const trimmed = raw.trim();
    const parsed = Number(trimmed);
    if (trimmed && Number.isFinite(parsed)) {
      commit(parsed);
    } else {
      setText(null);
      setDraft(value);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 shrink-0 px-2 text-xs tabular-nums"
          disabled={value <= PLAYBACK_OFFSET_MS.min}
          onClick={() => commit(value - NUDGE_STEP_MS)}
        >
          -{NUDGE_STEP_MS}
        </Button>
        <Slider
          className="flex-1"
          value={[draft]}
          min={PLAYBACK_OFFSET_MS.min}
          max={PLAYBACK_OFFSET_MS.max}
          step={10}
          aria-label={label}
          onValueChange={(values) => {
            if (values[0] !== undefined) setDraft(values[0]);
          }}
          onValueCommit={(values) => {
            if (values[0] !== undefined) commit(values[0]);
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 shrink-0 px-2 text-xs tabular-nums"
          disabled={value >= PLAYBACK_OFFSET_MS.max}
          onClick={() => commit(value + NUDGE_STEP_MS)}
        >
          +{NUDGE_STEP_MS}
        </Button>
      </div>
      <div className="flex items-center justify-end gap-1.5">
        <Input
          className="h-8 w-24 px-2 text-center tabular-nums"
          type="text"
          inputMode="text"
          aria-label={label}
          value={text ?? String(draft)}
          onChange={(event) => setText(event.target.value)}
          onBlur={() => commitText(text)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              commitText(event.currentTarget.value);
              event.currentTarget.blur();
            } else if (event.key === 'Escape') {
              setText(null);
              setDraft(value);
            }
          }}
        />
        <span className="text-xs text-muted-foreground">ms</span>
      </div>
    </div>
  );
}
