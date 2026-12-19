import React, { useEffect } from 'react';
import { AppState } from 'react-native';
import { addPushTokenListener } from 'expo-notifications';
import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DarkTheme, ThemeProvider } from '@react-navigation/native';
import { SettingsProvider, useSettings } from '../hooks/useSettings';
import { PrinterProvider } from '../hooks/usePrinterTransport';
import { useMoonraker } from '../hooks/useMoonraker';
import KlipperPromptDialog from '../components/KlipperPromptDialog';
import FirstRunSetup from '../components/FirstRunSetup';
import {
  configureFcmForPrinter,
  initNotifications,
  registerFcmDeviceToken,
  subscribeToFcmAnnouncements,
} from '../services/notifications';
import { getSharedMakerWorldLink, getSharedModelFile } from '../services/nativeSlicer';
import { setPendingModel } from '../services/pendingModel';
import { colors } from '../constants/theme';

const theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: colors.bg,
    card: colors.card,
    border: colors.border,
    text: colors.text,
    primary: colors.primary,
  },
};

export default function RootLayout() {
  useEffect(() => {
    initNotifications();
  }, []);

  return (
    <SafeAreaProvider>
      <SettingsProvider>
        <AppShell />
      </SettingsProvider>
    </SafeAreaProvider>
  );
}

function AppShell() {
  const { settings, loaded } = useSettings();
  const router = useRouter();

  useEffect(() => {
    if (!loaded || settings.notificationMode !== 'fcm') return;
    void registerFcmDeviceToken().then((token) => {
      if (token) return subscribeToFcmAnnouncements();
    }).catch(() => {});
  }, [loaded, settings.notificationMode]);

  useEffect(() => {
    getSharedMakerWorldLink().then((shared) => {
      if (shared.hasMakerWorldUrl) {
        router.replace('/slicer');
      }
    }).catch(() => {});

    // Open-with / share file — import before tabs mount when possible.
    getSharedModelFile()
      .then((file) => {
        if (!file) return;
        setPendingModel(file);
        router.replace('/slicer');
      })
      .catch(() => {});
  }, [router]);

  return (
    <>
      <PrinterProvider>
        <PrinterPushRegistration />
        <ThemeProvider value={theme}>
          <StatusBar style="light" />
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="makerworld-login" options={{ presentation: 'modal' }} />
            <Stack.Screen name="makerworld-download" options={{ presentation: 'modal' }} />
          </Stack>
          {/* A printer can raise a prompt at any moment, including from a job
              started elsewhere, so this lives above the whole navigator rather
              than on any one screen. */}
          <KlipperPromptDialog />
        </ThemeProvider>
      </PrinterProvider>
      <FirstRunSetup visible={loaded && settings.printers.length === 0} />
    </>
  );
}

function PrinterPushRegistration() {
  const { settings, loaded } = useSettings();
  const { connection, activeUrl, status } = useMoonraker();
  const printer = settings.printers.find((entry) => entry.id === settings.activePrinterId);
  const printerId = printer?.kind === 'snapmaker-u1' ? printer.id : '';
  const printState = status.print_stats?.state;
  const canConfigure = Boolean(printState && printState !== 'printing' && printState !== 'paused');

  useEffect(() => {
    if (!loaded || settings.notificationMode !== 'fcm' || !canConfigure
      || !printerId || !activeUrl || connection !== 'connected') return;
    const refresh = (token?: string) => {
      void configureFcmForPrinter(activeUrl, printerId, { sendTest: false, token }).catch(() => {});
    };
    refresh();
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    const push = addPushTokenListener(({ type, data }) => {
      if (type === 'android' && typeof data === 'string') refresh(data);
    });
    return () => {
      app.remove();
      push.remove();
    };
  }, [activeUrl, canConfigure, connection, loaded, printerId, settings.notificationMode]);
  return null;
}
