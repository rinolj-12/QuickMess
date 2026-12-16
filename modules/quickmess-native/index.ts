import { type EventSubscription, requireOptionalNativeModule } from 'expo-modules-core';

export interface ApkDownloadProgressEvent {
  bytesRead: number;
  contentLength: number;
  progress: number;
}

export interface ApkInstallResult {
  status: 'installing' | 'needs_permission' | 'error';
  filePath?: string;
  message?: string;
}

interface QuickMessNativeModuleInterface {
  updateWidgetState(
    dailyAllowanceText: string,
    walletBalanceText: string,
    slotStatusText: string,
    updatedAtText: string,
  ): Promise<boolean>;
  setAppIconAccent(accentId: string): Promise<boolean>;
  canRequestPackageInstalls(): Promise<boolean>;
  openInstallUnknownAppsSettings(): Promise<boolean>;
  installDownloadedApk(filePath: string): Promise<ApkInstallResult>;
  downloadAndInstallApk(url: string, fileName: string): Promise<ApkInstallResult>;
  addListener(
    eventName: 'onApkDownloadProgress',
    listener: (ev: ApkDownloadProgressEvent) => void,
  ): EventSubscription;
}

const nativeModule = requireOptionalNativeModule<QuickMessNativeModuleInterface>('QuickMessNative');

export type HapticEffectName =
  | 'tick'
  | 'tap'
  | 'toggleOn'
  | 'detent'
  | 'heavy'
  | 'reject'
  | 'success'
  | 'softFall'
  | 'deep';

interface QuickMessHapticsNativeModule {
  play(effect: HapticEffectName, intensity?: number): boolean;
}

const hapticsNativeModule = requireOptionalNativeModule<QuickMessHapticsNativeModule>('QuickMessHaptics');

export function playNativeHaptic(effect: HapticEffectName, intensity = 1.0): boolean {
  if (!hapticsNativeModule) return false;
  return hapticsNativeModule.play(effect, intensity);
}

export async function updateWidgetState(
  dailyAllowanceText: string,
  walletBalanceText: string,
  slotStatusText: string,
  updatedAtText: string,
): Promise<boolean> {
  if (!nativeModule) return false;
  return nativeModule.updateWidgetState(
    dailyAllowanceText,
    walletBalanceText,
    slotStatusText,
    updatedAtText,
  );
}

export async function setAppIconAccent(accentId: string): Promise<boolean> {
  if (!nativeModule) return false;
  return nativeModule.setAppIconAccent(accentId);
}

export async function canRequestPackageInstalls(): Promise<boolean> {
  if (!nativeModule) return false;
  return nativeModule.canRequestPackageInstalls();
}

export async function openInstallUnknownAppsSettings(): Promise<boolean> {
  if (!nativeModule) return false;
  return nativeModule.openInstallUnknownAppsSettings();
}

export async function installDownloadedApk(filePath: string): Promise<ApkInstallResult> {
  if (!nativeModule) return { status: 'error', message: 'Native module unavailable' };
  return nativeModule.installDownloadedApk(filePath);
}

export async function downloadAndInstallApk(url: string, fileName: string): Promise<ApkInstallResult> {
  if (!nativeModule) return { status: 'error', message: 'Native module unavailable' };
  return nativeModule.downloadAndInstallApk(url, fileName);
}

export function addApkDownloadProgressListener(
  listener: (ev: ApkDownloadProgressEvent) => void,
): EventSubscription | null {
  return nativeModule?.addListener('onApkDownloadProgress', listener) ?? null;
}
