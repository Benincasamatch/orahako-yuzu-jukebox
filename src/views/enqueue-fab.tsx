import { Button, Spinner } from '@orahako/ui-primitives';
import { Plus } from 'lucide-react';

/** Floating commit button shared by every track list; the label carries the count. */
export function EnqueueFab({ count, label, pending, onClick }: {
  count: number;
  label: string;
  pending: boolean;
  onClick: () => void;
}) {
  if (count === 0) return null;
  return (
    <div className="pointer-events-none sticky bottom-3 z-10 flex justify-end">
      <Button className="pointer-events-auto shadow-lg" disabled={pending} onClick={onClick}>
        {pending ? <Spinner className="mr-1.5 h-4 w-4" /> : <Plus className="mr-1.5 h-4 w-4" />}
        {label}
      </Button>
    </div>
  );
}
