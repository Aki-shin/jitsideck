import type { LiveParticipantState } from '@jitsideck/shared';

export interface JitsiExternalAPIInstance {
  executeCommand: (command: string, ...args: unknown[]) => void;
  addListener: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener: (event: string, listener: (...args: unknown[]) => void) => void;
  getParticipantsInfo: () => Array<{
    participantId: string;
    displayName?: string;
    formattedDisplayName?: string;
  }>;
  getNumberOfParticipants: () => number;
  dispose: () => void;
}

declare global {
  interface Window {
    JitsiMeetExternalAPI?: new (
      domain: string,
      options: Record<string, unknown>,
    ) => JitsiExternalAPIInstance;
  }
}

export interface MeetingBridge {
  mode: 'jitsi' | 'demo';
  hangup: () => void;
}

export interface MeetingLiveCallbacks {
  onBridgeReady: (bridge: MeetingBridge | null) => void;
  onParticipantsChange: (participants: LiveParticipantState[]) => void;
  onConferenceJoined: (mode: 'jitsi' | 'demo') => void;
  onConferenceLeft: () => void;
}
