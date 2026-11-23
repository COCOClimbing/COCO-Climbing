import { requireOptionalNativeModule } from 'expo-modules-core';

export interface LiveActivityStart {
  sessionId: string;
  startedAtMs: number;
  indoor: boolean;
  colorIds: string[];
  colorLabels: string[];
  colorHexes: string[];
}

export interface LiveActivityState {
  sessionId: string;
  climbCount: number;
  sendCount: number;
  climbType: string;
  climbTypeLabel: string;
  gradeSystem: string;
  grades: string[];
  gradeIndex: number;
}

export interface PendingLockScreenClimb {
  id: string;
  sessionId: string;
  loggedAt: string;
  updatedAt: string;
  rev: number;
  type: string;
  grade: string;
  gradeSystem: string;
  outcome: 'send' | 'flash' | 'attempt';
  holdColor?: string;
  holdColorLabel?: string;
  attempts: number;
  deleted?: boolean; // undone on the lock screen
}

interface NativeModule {
  isSupported(): boolean;
  start(start: LiveActivityStart, state: LiveActivityState): Promise<boolean>;
  update(state: LiveActivityState): Promise<void>;
  end(): Promise<void>;
  currentSessionId(): string | null;
  getPendingClimbs(): string;
  removePendingClimbs(keys: string[]): void; // "id:rev"
  addListener(event: 'onChange', cb: () => void): { remove(): void };
}

// null on Android, web, and any binary built before the module existed (an OTA
// update can carry this JS to an older build), so every caller must handle it.
export const CocoLiveActivity = requireOptionalNativeModule<NativeModule>('CocoLiveActivity');
