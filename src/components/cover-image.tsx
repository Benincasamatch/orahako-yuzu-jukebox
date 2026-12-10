import { Disc3 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

export interface CoverImageProps {
  src?: string;
  alt?: string;
  className?: string;
  loading?: 'lazy' | 'eager';
  fallback?: ReactNode;
  iconClassName?: string;
}

/**
 * Artwork image with automatic `onError` fallback so 404 cover responses render
 * a clean placeholder icon instead of a broken image.
 */
export function CoverImage({
  src,
  alt = '',
  className = 'h-full w-full object-cover',
  loading = 'lazy',
  fallback,
  iconClassName = 'h-4 w-4',
}: CoverImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={alt}
        className={className}
        loading={loading}
        onError={() => setFailed(true)}
      />
    );
  }

  if (fallback !== undefined) {
    return <>{fallback}</>;
  }

  return (
    <span className="flex h-full w-full items-center justify-center text-muted-foreground">
      <Disc3 className={iconClassName} />
    </span>
  );
}
