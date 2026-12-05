import { fileUrl, type FileEntry } from './moonraker';

type TimelapseRoot = 'timelapse' | 'camera';

export interface TimelapseClip {
  path: string;
  name: string;
  size: number;
  modified: number;
  videoUrl: string;
  posterUrl: string | null;
}

export function selectTimelapseRoot(roots: readonly { name: string }[]): TimelapseRoot | null {
  // PAXX exposes its camera directory through the standard Moonraker timelapse alias.
  if (roots.some(({ name }) => name === 'timelapse')) return 'timelapse';
  return roots.some(({ name }) => name === 'camera') ? 'camera' : null;
}

export function buildTimelapseClips(
  base: string,
  root: TimelapseRoot,
  files: readonly FileEntry[],
): TimelapseClip[] {
  const posters = new Map(
    files
      .filter((file) => /\.jpe?g$/i.test(file.path))
      .map((file) => [file.path.replace(/\.jpe?g$/i, ''), file.path]),
  );
  return files
    .filter((file) => /\.(mp4|mkv|webm)$/i.test(file.path))
    .sort((a, b) => b.modified - a.modified)
    .map((video) => {
      const stem = video.path.replace(/\.\w+$/, '');
      const poster = posters.get(stem) ?? posters.get(`${stem}_cover`);
      return {
        path: video.path,
        name: stem.slice(stem.lastIndexOf('/') + 1),
        size: video.size,
        modified: video.modified,
        videoUrl: fileUrl(base, root, video.path),
        posterUrl: poster ? fileUrl(base, root, poster) : null,
      };
    });
}
