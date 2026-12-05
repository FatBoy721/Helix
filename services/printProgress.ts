import { NativeModules, Platform } from 'react-native';

type PrintProgressModule = {
  start(printerId: string, printerName: string, filename: string, endpoints: string[]): void;
  stopUnlessTracking(printerId: string): void;
};

export const printProgress = Platform.OS === 'android'
  ? NativeModules.HelixPrintProgress as PrintProgressModule | undefined
  : undefined;
