import { Button, Spinner } from '@orahako/ui-primitives';
import { Plus } from 'lucide-react';

/** Floating commit button shared by every track list; clears the mobile mini-player bar. */
export function EnqueueFab({ count, label, pending, onClick }: {
  count: number;
  label: string;
  pending: boolean;
  onClick: () => void;
}) {
  if (count === 0) return null;
  return (
    <div className="yuzu-enqueue-fab pointer-events-none fixed inset-x-0 z-30 flex justify-end px-4 md:sticky md:bottom-3 md:inset-x-auto md:z-10 md:px-0">
      <Button className="pointer-events-auto rounded-full shadow-lg" disabled={pending} onClick={onClick}>
        {pending ? <Spinner className="mr-1.5 h-4 w-4" /> : <Plus className="mr-1.5 h-4 w-4" />}
        {label}
      </Button>
    </div>
  );
}
