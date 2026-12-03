'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

/**
 * An image from an endpoint that requires a bearer token.
 *
 * A plain `<img src>` cannot be used: both access tokens in this app live in
 * memory rather than a cookie, so the browser's own request for the image
 * carries no Authorization header and comes back 401. The bytes are fetched
 * with the API client instead and handed to the DOM as an object URL.
 *
 * The URL is revoked on unmount and whenever the path changes. Without that,
 * every opened application would pin its photos in memory for the lifetime of
 * the tab -- which for a reviewer working a queue is the whole session.
 *
 * `fetcher` is injected rather than imported so the same component serves the
 * trader app and the staff console, which authenticate with different tokens.
 */
export function AuthImage({
  path,
  fetcher,
  alt,
  className = '',
}: {
  path: string;
  fetcher: (path: string) => Promise<Blob>;
  alt: string;
  className?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let revoked = false;
    let objectUrl: string | null = null;
    setUrl(null);
    setFailed(false);

    void (async () => {
      try {
        const blob = await fetcher(path);
        if (revoked) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch {
        if (!revoked) setFailed(true);
      }
    })();

    return () => {
      revoked = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path, fetcher]);

  if (failed) {
    return (
      <div
        className={`flex items-center justify-center rounded-lg border border-border bg-muted/40 text-[10px] text-muted-foreground ${className}`}
      >
        Not available
      </div>
    );
  }

  if (!url) {
    return (
      <div
        className={`flex items-center justify-center rounded-lg border border-border bg-muted/40 ${className}`}
      >
        <Loader2 size={14} className="animate-spin text-muted-foreground" />
      </div>
    );
  }

  // eslint-disable-next-line @next/next/no-img-element -- an object URL cannot
  // go through next/image, which needs a path the optimiser can fetch.
  return <img src={url} alt={alt} className={`object-cover ${className}`} />;
}
