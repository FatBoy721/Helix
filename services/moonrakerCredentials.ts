import { NativeModules, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { normalizeMoonrakerUrl } from './moonraker';
import type { PrinterEntry } from './settingsMigration';

const native = Platform.OS === 'android' ? NativeModules.HelixMoonrakerCredentials as {
  replaceRoutes: (routes: Record<string, string>) => Promise<void>;
  download: (url: string, localUri: string) => Promise<string>;
} | undefined : undefined;

const validKey = (key: string) => /^[!-~]{1,256}$/.test(key);
const storageKey = (id: string) => /^[A-Za-z0-9._-]{1,128}$/.test(id) ? `helix.moonraker.${id}` : null;
let configuredRoutes = new Set<string>();
let refreshGeneration = 0;

function printerRoutes(printer: PrinterEntry): string[] {
  if (printer.kind !== 'snapmaker-u1' && printer.kind !== 'generic-klipper') return [];
  return [...new Set([printer.url, printer.tailscaleUrl].map(normalizeMoonrakerUrl).filter(Boolean))];
}

async function readRecord(id: string): Promise<{ apiKey: string; routes: string[] } | null> {
  const key = storageKey(id);
  if (!native || !key) return null;
  const saved = await SecureStore.getItemAsync(key);
  if (!saved) return null;
  try {
    const record = JSON.parse(saved);
    if (typeof record.apiKey === 'string' && validKey(record.apiKey) && Array.isArray(record.routes)) {
      return { apiKey: record.apiKey, routes: record.routes.filter((url: unknown) => typeof url === 'string') };
    }
  } catch {
    // Ignore a malformed record and allow the key to be entered again.
  }
  return null;
}

export function hasMoonrakerCredentialEditor(): boolean {
  return !!native;
}

export async function hasSavedMoonrakerKey(printer: PrinterEntry): Promise<boolean> {
  const saved = await readRecord(printer.id);
  return printerRoutes(printer).some((route) => saved?.routes.includes(route));
}

export async function saveMoonrakerKey(printer: PrinterEntry, apiKey: string): Promise<void> {
  if (!native) return;
  if (!apiKey) return deleteMoonrakerKey(printer.id);
  const key = storageKey(printer.id);
  if (!key || !validKey(apiKey)) throw new Error('Enter a Moonraker API key without spaces.');
  const routes = printerRoutes(printer);
  if (!routes.length || routes.some((route) => {
    const url = new URL(route);
    return url.username || url.password || url.search || url.hash;
  })) throw new Error('Use valid printer URLs without embedded credentials.');
  await SecureStore.setItemAsync(key, JSON.stringify({ apiKey, routes }));
}

export async function deleteMoonrakerKey(id: string): Promise<void> {
  const key = storageKey(id);
  if (native && key) await SecureStore.deleteItemAsync(key);
}

export async function syncMoonrakerKeys(printers: PrinterEntry[], activePrinterId: string): Promise<void> {
  if (!native) return;
  const generation = ++refreshGeneration;
  const records = await Promise.all(printers.map(async (printer) => {
    const routes = printerRoutes(printer);
    const saved = routes.length ? await readRecord(printer.id).catch(() => null) : null;
    return { id: printer.id, routes: routes.filter((route) => saved?.routes.includes(route)), apiKey: saved?.apiKey };
  }));
  if (generation !== refreshGeneration) return;
  const owners = new Map<string, { id: string; apiKey: string }>();
  const conflicts = new Set<string>();
  for (const { id, routes, apiKey } of records) {
    if (!apiKey) continue;
    for (const route of routes) {
      const owner = owners.get(route);
      if (owner && owner.apiKey !== apiKey) conflicts.add(route);
      if (!owner || id === activePrinterId) owners.set(route, { id, apiKey });
    }
  }
  const active = records.find(({ id }) => id === activePrinterId);
  // An unkeyed active profile at a shared address must never inherit another profile's key.
  const activeRoutes = printers.find(({ id }) => id === activePrinterId);
  for (const route of activeRoutes ? printerRoutes(activeRoutes) : []) {
    if (!active?.routes.includes(route)) owners.delete(route);
  }
  const entries = [...owners].filter(([route, owner]) => !conflicts.has(route) || owner.id === activePrinterId);
  await native.replaceRoutes(Object.fromEntries(entries.map(([route, owner]) => [route, owner.apiKey])));
  if (generation === refreshGeneration) configuredRoutes = new Set(entries.map(([route]) => route));
}

export function hasMoonrakerKey(base: string): boolean {
  return configuredRoutes.has(normalizeMoonrakerUrl(base));
}

export function downloadAuthorizedMoonrakerFile(url: string, localUri: string): Promise<string> {
  if (!native) throw new Error('Authenticated Moonraker downloads require the Android app.');
  return native.download(url, localUri);
}
