import { configureBespok3dSpoolman } from './bespok3d';
import { hasBespok3dAccess } from './bespok3dCredentials';
import { readBespok3dCredentialRecord } from './bespok3dSecureStore';
import { api, applyConfigIfChanged, fileUrl, normalizeBaseUrl } from './moonraker';

const LEGACY_DIR = 'extended/moonraker';
const LEGACY_FILE = 'spoolman.cfg';
const HELIX_HEADER = '# Spoolman filament tracking (written by Helix)';

type PaxxSpoolmanSetting = {
  id: string;
  current: string;
  options?: Record<string, { inputs?: { name: string }[] }>;
};

async function fetchConfig(url: string, timeout: number, options?: RequestInit) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    return { ok: response.ok, status: response.status, text: await response.text() };
  } finally {
    clearTimeout(timer);
  }
}

function spoolmanUrl(input: string): string {
  const clean = input.trim();
  try {
    if (!clean || /[\s\\#?]/.test(clean) || (clean.includes('://') && !/^https?:\/\//i.test(clean))) {
      throw new Error();
    }
    const url = new URL(normalizeBaseUrl(clean));
    if (!url.hostname || url.username || url.password) throw new Error();
    return url.toString().replace(/\/+$/, '');
  } catch {
    throw new Error('Enter a valid HTTP or HTTPS Spoolman server URL without credentials.');
  }
}

async function assertIdle(base: string): Promise<void> {
  const { status } = await api.queryObjects<{
    print_stats?: { state?: string };
    idle_timeout?: { state?: string };
  }>(base, ['print_stats', 'idle_timeout']);
  const state = status?.print_stats?.state;
  if (!state || ['printing', 'paused'].includes(state) || status.idle_timeout?.state === 'Printing') {
    throw new Error('Apply Spoolman settings when the printer is idle.');
  }
}

async function configurePaxx(base: string, server: string, usesSpoolLink: boolean, current?: string) {
  const settingsUrl = new URL('/firmware-config/api/settings', base);
  if (settingsUrl.port === '7125') settingsUrl.port = '';
  const response = await fetchConfig(settingsUrl.toString(), 10000).catch(() => undefined);
  if (!response?.ok || !response.text.trimStart().startsWith('{')) {
    throw new Error('Open PAXX Firmware Config on the printer to set the Spoolman server.');
  }
  const settings = JSON.parse(response.text) as { snapmaker_components?: { items?: PaxxSpoolmanSetting[] } };
  const setting = settings.snapmaker_components?.items?.find(({ id }) => id === 'spoolman');
  if (setting) {
    if (current && !usesSpoolLink) {
      throw new Error('Remove the legacy Spoolman config before enabling SpoolLink in PAXX Firmware Config.');
    }
    const mode = setting.current === 'force_generic' ? 'force_generic' : 'enabled';
    if (!['disabled', 'enabled', 'force_generic'].includes(setting.current)
      || !setting.options?.[mode]?.inputs?.some(({ name }) => name === 'SPOOLMAN_URL')) {
      throw new Error('Open PAXX Firmware Config on the printer to set the Spoolman server.');
    }
    await assertIdle(base);
    const result = await fetchConfig(`${settingsUrl}/spoolman/${mode}`, 75000, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ SPOOLMAN_URL: server }),
    });
    if (!result.ok || !result.text.includes('SUCCESS: Setting updated successfully')) {
      throw new Error('PAXX could not apply the Spoolman server. Check that the printer can reach it.');
    }
    return;
  }
  if (usesSpoolLink) throw new Error('Open PAXX Firmware Config on the printer to set the Spoolman server.');

  const file = await fetchConfig(fileUrl(base, 'config', `${LEGACY_DIR}/${LEGACY_FILE}`), 8000);
  let content = `${HELIX_HEADER}\n[spoolman]\nserver: ${server}\nsync_rate: 5\n`;
  if (file.ok) {
    const existing = file.text;
    const serverLine = /^(\[spoolman\]\r?\n)server: [^\r\n]*/m;
    if (existing.split(/\r?\n/, 1)[0] !== HELIX_HEADER || !serverLine.test(existing)) {
      throw new Error('Update the existing Spoolman configuration in Moonraker.');
    }
    content = existing.replace(serverLine, (_line, section: string) => `${section}server: ${server}`);
  } else if (file.status !== 404 || current) {
    throw new Error('Update the existing Spoolman configuration in Moonraker.');
  }
  await assertIdle(base);
  if (!await applyConfigIfChanged(base, LEGACY_DIR, LEGACY_FILE, content)) {
    await api.restartMoonraker(base);
  }
}

export async function configurePrinterSpoolman(base: string, printerId: string, input: string): Promise<string> {
  if (!base) throw new Error('Connect to the printer before setting up Spoolman.');
  const server = spoolmanUrl(input);
  const { files, config } = await api.serverConfig(base);
  const current = config?.spoolman?.server;
  if (current && normalizeBaseUrl(current) === server) return server;

  const bespok3d = files?.some(({ filename }) => /(?:^|\/)bespok3d\/moonraker\//.test(filename));
  if (bespok3d) {
    const owner = files?.find(({ sections }) => sections.includes('spoolman'));
    if (current && !/(?:^|\/)bespok3d\/moonraker\//.test(owner?.filename ?? '')) {
      throw new Error('Resolve the existing Moonraker Spoolman configuration before using the Bespok3D plugin.');
    }
    const credentials = await readBespok3dCredentialRecord(printerId);
    if (!hasBespok3dAccess(credentials)) throw new Error('Pair Helix with Bespok3D in Tools first.');
    await assertIdle(base);
    await configureBespok3dSpoolman(base, credentials, server);
  } else {
    const configFile = await fetchConfig(fileUrl(base, 'config', 'moonraker.conf'), 8000);
    if (!configFile.ok || !/^\s*\[include\s+extended\/moonraker\/\*\.cfg\]/mi.test(configFile.text)) {
      throw new Error('Configure Spoolman in this printer’s Moonraker configuration. Its firmware exposes no Helix setup integration.');
    }
    const usesSpoolLink = !!config?.spoollink;
    const owner = files?.find(({ sections }) => sections.includes('spoolman'));
    if (current && !usesSpoolLink && !/(?:^|\/)extended\/moonraker\/spoolman\.cfg$/.test(owner?.filename ?? '')) {
      throw new Error('Update the existing Spoolman configuration in Moonraker.');
    }
    await configurePaxx(base, server, usesSpoolLink, current);
  }

  const deadline = Date.now() + 45000;
  do {
    const live = await api.serverConfig(base).catch(() => undefined);
    const effective = live?.config?.spoolman?.server;
    if (effective && normalizeBaseUrl(effective) === server) return server;
    await new Promise((resolve) => setTimeout(resolve, 1200));
  } while (Date.now() < deadline);
  throw new Error('Moonraker did not report the new Spoolman server. Check the printer’s configuration.');
}
