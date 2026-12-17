import { Button, Spinner } from '@orahako/ui-primitives';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LyricLine } from '../player/lyrics';

interface LyricsPanelProps {
  lines: LyricLine[];
  activeIndex: number;
  emptyText: string;
  followText: string;
  loading?: boolean;
  loadingText?: string;
  emptyAction?: ReactNode;
  footer?: ReactNode;
  large?: boolean;
  onSeek?: (positionMs: number) => void;
}

// Mirrors the reference LyricsPanel's five-second manual browsing window.
// Scroll only this viewport: scrollIntoView would also move the host page.
export function LyricsPanel({
  lines,
  activeIndex,
  emptyText,
  followText,
  loading = false,
  loadingText,
  emptyAction,
  footer,
  large = false,
  onSeek,
}: LyricsPanelProps) {
  const viewport = useRef<HTMLOListElement>(null);
  const lineRefs = useRef<Array<HTMLLIElement | null>>([]);
  const holdTimer = useRef<number | undefined>(undefined);
  const [following, setFollowing] = useState(true);
  const resume = () => {
    window.clearTimeout(holdTimer.current);
    holdTimer.current = undefined;
    setFollowing(true);
  };
  const browse = () => {
    setFollowing(false);
    window.clearTimeout(holdTimer.current);
    holdTimer.current = window.setTimeout(resume, 5000);
  };

  useEffect(() => {
    resume();
    lineRefs.current.length = lines.length;
    return () => {
      window.clearTimeout(holdTimer.current);
    };
  }, [lines]);

  useEffect(() => {
    if (!following) return;
    const container = viewport.current;
    const line = lineRefs.current[activeIndex];
    if (!container || !line) return;
    const center = () => {
      const containerBox = container.getBoundingClientRect();
      const lineBox = line.getBoundingClientRect();
      container.scrollTo({
        top: container.scrollTop + lineBox.top - containerBox.top - (container.clientHeight - lineBox.height) / 2,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
    };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(container);
    return () => observer.disconnect();
  }, [activeIndex, following, lines]);

  if (loading && lines.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2.5 px-4 text-center text-sm text-muted-foreground">
        <Spinner className="h-5 w-5" />
        <span>{loadingText || emptyText}</span>
      </div>
    );
  }

  if (lines.length === 0) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center text-sm text-muted-foreground">
          <p>{emptyText}</p>
          {emptyAction}
        </div>
        {footer}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative min-h-0 flex-1">
        <ol
          ref={viewport}
          tabIndex={0}
          aria-label={emptyText}
          onWheel={browse}
          onTouchMove={browse}
          onKeyDown={(event) => {
            if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) browse();
          }}
          className={`yuzu-lyrics h-full overflow-y-auto overscroll-contain text-center ${large ? 'yuzu-lyrics-large md:text-left' : ''}`}
        >
          <li aria-hidden className="h-[50%]" />
          {lines.map((line, index) => (
            <li
              key={`${line.timeMs}:${index}`}
              ref={(element) => { lineRefs.current[index] = element; }}
              aria-current={index === activeIndex ? 'true' : undefined}
              className={`px-4 py-3 transition-colors ${index === activeIndex ? 'font-semibold text-primary' : 'text-muted-foreground'}`}
            >
              {onSeek ? (
                <button type="button" className="w-full rounded-md text-inherit focus-visible:outline-2 focus-visible:outline-primary" onClick={() => { onSeek(line.timeMs); resume(); }}>
                  <span className="block">{line.text || '♪'}</span>
                  {line.translation && <span className="mt-1 block text-[0.7em] opacity-80">{line.translation}</span>}
                </button>
              ) : (
                <>
                  <p>{line.text || '♪'}</p>
                  {line.translation && <p className="mt-1 text-[0.7em] opacity-80">{line.translation}</p>}
                </>
              )}
            </li>
          ))}
          <li aria-hidden className="h-[50%]" />
        </ol>
        {!following && (
          <Button
            size="sm"
            variant="secondary"
            className="absolute bottom-2 left-1/2 max-w-full -translate-x-1/2"
            onClick={(event) => {
              event.stopPropagation();
              resume();
            }}
          >
            {followText}
          </Button>
        )}
      </div>
      {footer}
    </div>
  );
}
