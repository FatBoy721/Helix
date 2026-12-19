import { isGuiWebcam, resolveCameraUrl, resolveSnapshotUrl, type WebcamInfo } from './moonraker';
import { printerProfile } from './printerProfiles';

export function dashboardPrintCamera(
  kind: string | undefined,
  cameraUrl: string,
  baseUrl: string,
  webcams: WebcamInfo[],
): { url: string; snapshotUrl: string } | null {
  const advertised = webcams.find((webcam) =>
    webcam.enabled && !isGuiWebcam(webcam) && webcam.stream_url.trim(),
  );
  const advertisedUrl = resolveCameraUrl(advertised?.stream_url ?? '', baseUrl);
  const advertisedOnly = kind === 'bambu-lan' || kind === 'flashforge-ad5x';
  const configured = advertisedOnly ? '' : resolveCameraUrl(cameraUrl, baseUrl);
  const preferAdvertised = kind === 'snapmaker-u1'
    && cameraUrl.trim() === printerProfile(kind).defaultCameraPath;
  const useAdvertised = !!advertisedUrl && (preferAdvertised || !configured);
  const url = useAdvertised ? advertisedUrl : configured;
  if (!url) return null;

  const match = useAdvertised
    ? advertised
    : webcams.find((webcam) => resolveCameraUrl(webcam.stream_url, baseUrl) === url);
  return { url, snapshotUrl: resolveSnapshotUrl(match?.snapshot_url, url, baseUrl) };
}
