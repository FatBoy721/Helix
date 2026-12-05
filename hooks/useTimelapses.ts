import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/moonraker';
import { buildTimelapseClips, selectTimelapseRoot, type TimelapseClip } from '../services/timelapses';

export interface TimelapseLibrary {
  clips: TimelapseClip[];
  loading: boolean;
  error: string;
  /** Combined size of every clip — timelapses are the biggest thing on the SD card. */
  totalBytes: number;
  refresh: () => void;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '--';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024).toFixed(0)} KB`;
}

export function useTimelapses(base: string, connected: boolean): TimelapseLibrary {
  const [library, setLibrary] = useState({
    base: '',
    clips: [] as TimelapseClip[],
    loading: false,
    error: '',
  });
  const requestId = useRef(0);

  const refresh = useCallback(() => {
    if (!base || !connected) return;
    const id = ++requestId.current;
    setLibrary((previous) => ({
      base,
      clips: previous.base === base ? previous.clips : [],
      loading: true,
      error: '',
    }));
    void (async () => {
      try {
        const roots = await api.listFileRoots(base);
        if (requestId.current !== id) return;
        const root = selectTimelapseRoot(roots);
        const files = root ? await api.listFilesRoot(base, root) : [];
        if (requestId.current !== id) return;
        const clips = root && Array.isArray(files) ? buildTimelapseClips(base, root, files) : [];
        setLibrary({ base, clips, loading: false, error: '' });
      } catch (reason) {
        if (requestId.current !== id) return;
        const error = reason instanceof Error ? reason.message : String(reason);
        setLibrary((previous) => ({ ...previous, loading: false, error }));
      }
    })();
  }, [base, connected]);

  useEffect(() => {
    refresh();
    return () => { requestId.current += 1; };
  }, [refresh]);

  const isCurrent = library.base === base;
  const clips = isCurrent ? library.clips : [];
  const loading = connected && isCurrent && library.loading;
  const error = isCurrent ? library.error : '';
  const totalBytes = clips.reduce((sum, c) => sum + c.size, 0);

  return { clips, loading, error, totalBytes, refresh };
}
