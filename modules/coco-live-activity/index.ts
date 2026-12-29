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
  config?: LiveActivityConfig;
}

// Widget behavior and wording, sent with every start/update so an OTA update can
// change them. Anything left out uses the widget's built-in default.
export interface LiveActivityConfig {
  undoSeconds?: number;        // how long Undo shows after a log; 0 hides it (max 25)
  showFlash?: boolean;
  showSameClimb?: boolean;     // the New / Same climb toggle
  sameAfterAttempt?: boolean;  // switch to Same climb after an Attempt
  newAfterSend?: boolean;      // switch back to New climb after a Send/Flash
  changeResetsToNew?: boolean; // changing grade/color switches to New climb
  showColors?: boolean;        // hold-color dots (indoor sessions only either way)
  showTimer?: boolean;         // session clock on the lock-screen card (off by default)
  labels?: Partial<Record<
    'flash' | 'send' | 'attempt' | 'attemptSame' | 'newClimb' | 'sameClimb' | 'undo' | 'undone' | 'logged' | 'hint',
    string
  >>;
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
