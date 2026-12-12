import type { JitsiRoomConfig, RolePermissions } from './types.js';

export const ALL_TOOLBAR_BUTTONS = [
  'microphone',
  'camera',
  'desktop',
  'chat',
  'raisehand',
  'participants-pane',
  'tileview',
  'fullscreen',
  'recording',
  'livestreaming',
  'security',
  'whiteboard',
  'select-background',
  'sharedvideo',
  'noisesuppression',
  'videoquality',
  'mute-everyone',
  'mute-video-everyone',
  'toggle-camera',
  'filmstrip',
  'stats',
  'closedcaptions',
  'profile',
  'invite',
  'settings',
  'shortcuts',
  'feedback',
  'download',
  'help',
  'hangup',
] as const;

export const DEFAULT_JITSI_CONFIG: JitsiRoomConfig = {
  // Audio & Video Media
  startWithAudioMuted: true,
  startWithVideoMuted: false,
  startAudioMuted: 0,
  startVideoMuted: 0,
  startAudioOnly: false,
  startSilent: false,
  resolution: 720,
  maxFps: 30,
  channelLastN: 12,
  videoCodec: 'VP9',
  audioQualityOpusMaxBitrate: 0,
  stereoAudio: false,
  enableNoiseSuppression: true,
  enableEchoCancellation: true,
  enableAutoGainControl: true,
  enableNoisyMicDetection: true,
  enableNoAudioDetection: false,
  enableP2P: true,
  disableSimulcast: false,
  enableLayerSuspension: true,

  // Access, Moderation & Security
  prejoinPageEnabled: true,
  enableLobby: false,
  requireDisplayName: true,
  disableRemoteMute: false,
  disableProfile: false,
  disableInviteFunctions: false,
  hideLobbyButton: false,
  disablePrivateChat: false,
  enableInsecureRoomNameWarning: false,
  enableClosePage: false,
  enableWelcomePage: false,
  subject: '',
  defaultLanguage: 'en',
  maxParticipants: 0,

  // Features & UI Chrome
  enableRecording: true,
  enableLiveStreaming: false,
  enableScreenSharing: true,
  enableWhiteboard: true,
  enablePolls: true,
  enableChat: true,
  enableReactions: true,
  enableRaiseHand: true,
  enableVirtualBackground: true,
  enableSharedVideo: true,
  enableShortcuts: true,
  startInTileView: true,
  tileViewMaxColumns: 4,
  hideConferenceSubject: false,
  hideConferenceTimer: false,
  hideParticipantsStats: false,
  disableSelfView: false,
  toolbarAlwaysVisible: false,
  backgroundImageUrl: '',
  themeBackground: '#0f172a',
  themeSurface: '#162033',
  themeAccent: '#0284c7',
  themeText: '#f8fafc',
  showBrandLogo: true,
  toolbarButtons: [
    'microphone',
    'camera',
    'desktop',
    'chat',
    'raisehand',
    'participants-pane',
    'tileview',
    'fullscreen',
    'recording',
    'security',
    'whiteboard',
    'select-background',
    'noisesuppression',
    'videoquality',
    'settings',
    'hangup',
  ],
};

export interface BuiltinPresetSeed {
  slug: string;
  name: string;
  description: string;
  icon: string;
  accentColor: string;
  config: JitsiRoomConfig;
}

export const BUILTIN_PRESETS: BuiltinPresetSeed[] = [
  {
    slug: 'team-meeting',
    name: 'Team Meeting',
    description: 'Balanced preset for daily team calls: tile view, screen sharing, chat, and whiteboard.',
    icon: 'users',
    accentColor: '#6366f1',
    config: {
      ...DEFAULT_JITSI_CONFIG,
      startWithAudioMuted: true,
      startWithVideoMuted: false,
      prejoinPageEnabled: true,
      enableLobby: false,
      enableWhiteboard: true,
      enableRecording: true,
      resolution: 720,
      maxParticipants: 30,
    },
  },
  {
    slug: 'webinar',
    name: 'Webinar / Presentation',
    description: 'Strict moderation: guests join muted with cameras off, lobby enabled, raise hand active.',
    icon: 'presentation',
    accentColor: '#ec4899',
    config: {
      ...DEFAULT_JITSI_CONFIG,
      startWithAudioMuted: true,
      startWithVideoMuted: true,
      prejoinPageEnabled: true,
      enableLobby: true,
      enableRecording: true,
      enableLiveStreaming: true,
      enableScreenSharing: true,
      enableWhiteboard: false,
      enablePolls: true,
      enableChat: true,
      enableRaiseHand: true,
      startInTileView: false,
      resolution: 1080,
      maxParticipants: 150,
      toolbarButtons: [
        'microphone',
        'camera',
        'desktop',
        'chat',
        'raisehand',
        'participants-pane',
        'recording',
        'livestreaming',
        'security',
        'fullscreen',
        'hangup',
      ],
    },
  },
  {
    slug: 'one-on-one',
    name: '1-on-1 Meeting',
    description: 'Private two-person call: instant join without prejoin, high video quality, and lobby protection.',
    icon: 'user-check',
    accentColor: '#10b981',
    config: {
      ...DEFAULT_JITSI_CONFIG,
      startWithAudioMuted: false,
      startWithVideoMuted: false,
      prejoinPageEnabled: false,
      enableLobby: true,
      enableRecording: true,
      enableWhiteboard: true,
      enablePolls: false,
      startInTileView: true,
      resolution: 1080,
      maxParticipants: 2,
      toolbarButtons: [
        'microphone',
        'camera',
        'desktop',
        'chat',
        'whiteboard',
        'recording',
        'settings',
        'hangup',
      ],
    },
  },
  {
    slug: 'interview',
    name: 'Interview',
    description: 'Room with waiting lobby, screen sharing, and a clean minimal interface.',
    icon: 'briefcase',
    accentColor: '#f59e0b',
    config: {
      ...DEFAULT_JITSI_CONFIG,
      startWithAudioMuted: false,
      startWithVideoMuted: false,
      prejoinPageEnabled: true,
      enableLobby: true,
      enableRecording: true,
      enableScreenSharing: true,
      enableWhiteboard: true,
      enablePolls: false,
      enableReactions: false,
      resolution: 720,
      maxParticipants: 6,
      toolbarButtons: [
        'microphone',
        'camera',
        'desktop',
        'chat',
        'whiteboard',
        'recording',
        'security',
        'hangup',
      ],
    },
  },
  {
    slug: 'workshop',
    name: 'Workshop',
    description: 'Group collaboration with interactive whiteboard, polls, and host controls.',
    icon: 'layers',
    accentColor: '#06b6d4',
    config: {
      ...DEFAULT_JITSI_CONFIG,
      startWithAudioMuted: true,
      startWithVideoMuted: false,
      prejoinPageEnabled: true,
      enableLobby: false,
      enableRecording: true,
      enableWhiteboard: true,
      enablePolls: true,
      enableChat: true,
      enableReactions: true,
      enableRaiseHand: true,
      startInTileView: true,
      resolution: 720,
      maxParticipants: 60,
    },
  },
];

export const DEFAULT_MEMBER_PERMISSIONS: RolePermissions = {
  canCreateRooms: false,
  canModerateRooms: false,
  canDeleteAnyRoom: false,
  canCreateModeratorInvites: false,
  canManageUsers: false,
  canManageRoles: false,
  canManageSettings: false,
};

export const ROLE_PERMISSIONS: Record<'ADMIN' | 'MODERATOR' | 'MEMBER', RolePermissions> = {
  ADMIN: {
    canCreateRooms: true,
    canModerateRooms: true,
    canDeleteAnyRoom: true,
    canCreateModeratorInvites: true,
    canManageUsers: true,
    canManageRoles: true,
    canManageSettings: true,
  },
  MODERATOR: {
    canCreateRooms: true,
    canModerateRooms: true,
    canDeleteAnyRoom: false,
    canCreateModeratorInvites: true,
    canManageUsers: false,
    canManageRoles: false,
    canManageSettings: false,
  },
  MEMBER: {
    ...DEFAULT_MEMBER_PERMISSIONS,
  },
};

export function getFallbackRolePermissions(role: string): RolePermissions {
  if (role === 'ADMIN') return ROLE_PERMISSIONS.ADMIN;
  if (role === 'MODERATOR') return ROLE_PERMISSIONS.MODERATOR;
  return ROLE_PERMISSIONS.MEMBER;
}

export function mergeJitsiConfig(
  base: JitsiRoomConfig | undefined,
  override: Partial<JitsiRoomConfig> | undefined,
): JitsiRoomConfig {
  return {
    ...DEFAULT_JITSI_CONFIG,
    ...(base ?? {}),
    ...(override ?? {}),
    toolbarButtons:
      override?.toolbarButtons ?? base?.toolbarButtons ?? DEFAULT_JITSI_CONFIG.toolbarButtons,
  };
}

export function buildJitsiConfigOverwrite(
  config: JitsiRoomConfig,
  isModerator: boolean,
): Record<string, unknown> {
  const buttons = new Set(config.toolbarButtons);
  if (!config.enableRecording || !isModerator) buttons.delete('recording');
  if (!config.enableLiveStreaming || !isModerator) buttons.delete('livestreaming');
  if (!config.enableScreenSharing) buttons.delete('desktop');
  if (!config.enableWhiteboard) buttons.delete('whiteboard');
  if (!config.enableChat) buttons.delete('chat');
  if (!config.enableRaiseHand) buttons.delete('raisehand');
  if (!config.enableVirtualBackground) buttons.delete('select-background');
  if (!config.enableSharedVideo) buttons.delete('sharedvideo');
  if (!config.enableShortcuts) buttons.delete('shortcuts');
  if (config.disableInviteFunctions) buttons.delete('invite');
  if (config.disableProfile) buttons.delete('profile');
  if (!isModerator) {
    buttons.delete('security');
    buttons.delete('mute-everyone');
    buttons.delete('mute-video-everyone');
  }

  const codecOrder = [
    config.videoCodec,
    ...(['VP9', 'VP8', 'H264', 'AV1'] as const).filter((c) => c !== config.videoCodec),
  ];

  const baseConfig: Record<string, unknown> = {
    defaultLanguage: config.defaultLanguage || 'ru',
    ...(config.subject?.trim() ? { subject: config.subject.trim() } : {}),
    startWithAudioMuted: config.startSilent ? true : isModerator ? false : config.startWithAudioMuted,
    startWithVideoMuted: config.startAudioOnly ? true : config.startWithVideoMuted,
    ...(config.startAudioMuted > 0 ? { startAudioMuted: config.startAudioMuted } : {}),
    ...(config.startVideoMuted > 0 ? { startVideoMuted: config.startVideoMuted } : {}),
    startAudioOnly: config.startAudioOnly,
    startSilent: config.startSilent,
    prejoinConfig: {
      enabled: config.prejoinPageEnabled,
    },
    requireDisplayName: config.requireDisplayName,
    disableRemoteMute: config.disableRemoteMute,
    disableProfile: config.disableProfile,
    disableInviteFunctions: config.disableInviteFunctions,
    hideLobbyButton: config.hideLobbyButton,
    enableInsecureRoomNameWarning: config.enableInsecureRoomNameWarning,
    enableNoisyMicDetection: config.enableNoisyMicDetection,
    enableNoAudioDetection: config.enableNoAudioDetection,
    enableWelcomePage: config.enableWelcomePage,
    enableClosePage: config.enableClosePage,
    disableDeepLinking: true,
    analytics: {
      disabled: true,
    },
    p2p: {
      enabled: config.enableP2P,
    },
    disableSimulcast: config.disableSimulcast,
    enableLayerSuspension: config.enableLayerSuspension,
    channelLastN: config.channelLastN,
    disableAEC: !config.enableEchoCancellation,
    disableNS: !config.enableNoiseSuppression,
    disableAGC: !config.enableAutoGainControl,
    disableAP: config.stereoAudio,
    audioQuality: {
      stereo: config.stereoAudio,
      ...(config.audioQualityOpusMaxBitrate > 0
        ? { opusMaxAverageBitrate: config.audioQualityOpusMaxBitrate }
        : {}),
    },
    videoQuality: {
      codecPreferenceOrder: codecOrder,
    },
    disablePolls: !config.enablePolls,
    disableReactions: !config.enableReactions,
    disableShortcuts: !config.enableShortcuts,
    disableSelfView: config.disableSelfView,
    disableVirtualBackground: !config.enableVirtualBackground,
    hideConferenceSubject: config.hideConferenceSubject,
    hideConferenceTimer: config.hideConferenceTimer,
    hideParticipantsStats: config.hideParticipantsStats,
    whiteboard: {
      enabled: config.enableWhiteboard,
    },
    fileRecordingsEnabled: false,
    localRecording: {
      disable: !config.enableRecording,
      notifyAllParticipants: false,
      disableSelfRecording: false,
    },
    liveStreamingEnabled: config.enableLiveStreaming,
    resolution: config.resolution,
    constraints: {
      video: {
        height: {
          ideal: config.resolution,
          max: config.resolution,
          min: 240,
        },
        frameRate: {
          max: config.maxFps,
        },
      },
    },
    desktopSharingFrameRate: {
      min: 5,
      max: Math.min(config.maxFps, 30),
    },
    remoteVideoMenu: {
      disableKick: !isModerator,
      disableGrantModerator: !isModerator,
      disablePrivateChat: config.disablePrivateChat,
    },
    toolbarButtons: Array.from(buttons),
    notifications: [],
    breakoutRooms: {
      hideAddRoomButton: true,
      hideAutoAssignButton: true,
      hideJoinRoomButton: true,
    },
  };

  return baseConfig;
}

export function buildJitsiInterfaceConfig(config: JitsiRoomConfig): Record<string, unknown> {
  return {
    SHOW_JITSI_WATERMARK: Boolean(config.showBrandLogo),
    SHOW_WATERMARK_FOR_GUESTS: Boolean(config.showBrandLogo),
    SHOW_BRAND_WATERMARK: false,
    SHOW_POWERED_BY: false,
    MOBILE_APP_PROMO: false,
    DEFAULT_BACKGROUND: config.themeBackground || '#0f172a',
    TILE_VIEW_MAX_COLUMNS: config.tileViewMaxColumns || (config.startInTileView ? 4 : 2),
    TOOLBAR_ALWAYS_VISIBLE: Boolean(config.toolbarAlwaysVisible),
  };
}

export function slugifyRoomName(input: string): string {
  const cyrMap: Record<string, string> = {
    '\u0430': 'a', '\u0431': 'b', '\u0432': 'v', '\u0433': 'g', '\u0434': 'd', '\u0435': 'e', '\u0451': 'e', '\u0436': 'zh', '\u0437': 'z',
    '\u0438': 'i', '\u0439': 'y', '\u043a': 'k', '\u043b': 'l', '\u043c': 'm', '\u043d': 'n', '\u043e': 'o', '\u043f': 'p', '\u0440': 'r',
    '\u0441': 's', '\u0442': 't', '\u0443': 'u', '\u0444': 'f', '\u0445': 'h', '\u0446': 'ts', '\u0447': 'ch', '\u0448': 'sh', '\u0449': 'sch',
    '\u044a': '', '\u044b': 'y', '\u044c': '', '\u044d': 'e', '\u044e': 'yu', '\u044f': 'ya',
  };
  return input
    .toLowerCase()
    .split('')
    .map((ch) => cyrMap[ch] ?? ch)
    .join('')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, i);
  return `${val >= 10 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}
