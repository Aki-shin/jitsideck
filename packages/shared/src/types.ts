export type UserRole = string;
export type UserAuthSource = 'LOCAL' | 'LDAP' | 'OIDC';
export type RoleColor = 'indigo' | 'cyan' | 'emerald' | 'amber' | 'rose' | 'slate';

export interface RolePermissions {
  canCreateRooms: boolean;
  canModerateRooms: boolean;
  canDeleteAnyRoom: boolean;
  canCreateModeratorInvites: boolean;
  canManageUsers: boolean;
  canManageRoles: boolean;
  canManageSettings: boolean;
}

export interface RoleDTO {
  id: string;
  name: string;
  description: string;
  color: RoleColor;
  isSystem: boolean;
  permissions: RolePermissions;
  usersCount?: number;
  createdAt: string;
  updatedAt: string;
}

export type RoomType = 'PERMANENT' | 'TEMPORARY';
export type RoomStatus = 'IDLE' | 'LIVE' | 'LOCKED' | 'ARCHIVED';
export type InviteRole = 'MODERATOR' | 'GUEST';
export type RecurrenceRule = 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
export type RecordingStatus = 'RECORDING' | 'PROCESSING' | 'READY' | 'FAILED';
export type JitsiJwtAlg = 'HS256' | 'RS256';
export type JitsiVideoCodec = 'VP8' | 'VP9' | 'H264' | 'AV1';
export type TurnAuthType = 'STATIC' | 'SHARED_SECRET';

export interface UserDTO {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  roleName?: string;
  roleColor?: RoleColor;
  permissions?: RolePermissions;
  authSource: UserAuthSource;
  avatarUrl: string | null;
  department: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface JitsiRoomConfig {
  // Audio & Video Media
  startWithAudioMuted: boolean;
  startWithVideoMuted: boolean;
  startAudioMuted: number;
  startVideoMuted: number;
  startAudioOnly: boolean;
  startSilent: boolean;
  resolution: 360 | 480 | 720 | 1080;
  maxFps: 15 | 24 | 30 | 60;
  channelLastN: number;
  videoCodec: JitsiVideoCodec;
  audioQualityOpusMaxBitrate: number;
  stereoAudio: boolean;
  enableNoiseSuppression: boolean;
  enableEchoCancellation: boolean;
  enableAutoGainControl: boolean;
  enableNoisyMicDetection: boolean;
  enableNoAudioDetection: boolean;
  enableP2P: boolean;
  disableSimulcast: boolean;
  enableLayerSuspension: boolean;

  // Access, Moderation & Security
  prejoinPageEnabled: boolean;
  enableLobby: boolean;
  requireDisplayName: boolean;
  disableRemoteMute: boolean;
  disableProfile: boolean;
  disableInviteFunctions: boolean;
  hideLobbyButton: boolean;
  disablePrivateChat: boolean;
  enableInsecureRoomNameWarning: boolean;
  enableClosePage: boolean;
  enableWelcomePage: boolean;
  subject: string;
  defaultLanguage: string;
  maxParticipants: number;

  // Features & UI Chrome
  enableRecording: boolean;
  enableLiveStreaming: boolean;
  enableScreenSharing: boolean;
  enableWhiteboard: boolean;
  enablePolls: boolean;
  enableChat: boolean;
  enableReactions: boolean;
  enableRaiseHand: boolean;
  enableVirtualBackground: boolean;
  enableSharedVideo: boolean;
  enableShortcuts: boolean;
  startInTileView: boolean;
  tileViewMaxColumns: number;
  hideConferenceSubject: boolean;
  hideConferenceTimer: boolean;
  hideParticipantsStats: boolean;
  disableSelfView: boolean;
  toolbarAlwaysVisible: boolean;
  // Room Branding (Background Image + Theme Colors via Jitsi brandingDataUrl)
  backgroundImageUrl: string;
  themeBackground: string;
  themeSurface: string;
  themeAccent: string;
  themeText: string;
  showBrandLogo: boolean;
  toolbarButtons: string[];
}

export interface PresetDTO {
  id: string;
  name: string;
  slug: string;
  description: string;
  icon: string;
  accentColor: string;
  isSystem: boolean;
  config: JitsiRoomConfig;
  createdAt: string;
  updatedAt: string;
}

export interface RoomDTO {
  id: string;
  name: string;
  slug: string;
  description: string;
  roomType: RoomType;
  status: RoomStatus;
  presetId: string | null;
  presetName?: string | null;
  ownerId: string;
  ownerName?: string;
  password: string | null;
  lobbyEnabled: boolean;
  allowPublicJoin: boolean;
  maxParticipants: number;
  configOverride: Partial<JitsiRoomConfig>;
  effectiveConfig?: JitsiRoomConfig;
  allowedUserIds: string[];
  activeParticipantsCount: number;
  lastActiveAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RoomInviteDTO {
  id: string;
  roomId: string;
  roomName?: string;
  roomSlug?: string;
  code: string;
  role: InviteRole;
  label: string;
  maxUses: number | null;
  usesCount: number;
  expiresAt: string | null;
  isRevoked: boolean;
  createdById: string;
  createdByName?: string;
  createdAt: string;
}

export interface ScheduledMeetingDTO {
  id: string;
  title: string;
  description: string;
  roomId: string;
  roomName?: string;
  roomSlug?: string;
  organizerId: string;
  organizerName?: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  recurrence: RecurrenceRule;
  status: 'SCHEDULED' | 'LIVE' | 'COMPLETED' | 'CANCELLED';
  invitees: string[];
  guestInviteCode?: string | null;
  moderatorInviteCode?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SessionParticipantDTO {
  id: string;
  sessionId: string;
  participantJid: string;
  userId: string | null;
  displayName: string;
  role: 'MODERATOR' | 'PARTICIPANT' | 'GUEST';
  joinedAt: string;
  leftAt: string | null;
  durationSeconds: number;
}

export interface CallSessionDTO {
  id: string;
  roomId: string | null;
  roomName: string;
  roomSlug: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
  peakParticipants: number;
  totalParticipants: number;
  status: 'ACTIVE' | 'ENDED';
  source: 'PANEL' | 'PROSODY_WEBHOOK' | 'DEMO';
  participants?: SessionParticipantDTO[];
}

export interface RecordingDTO {
  id: string;
  roomId: string | null;
  roomSlug: string;
  roomName: string;
  sessionId: string | null;
  title: string;
  filename: string;
  fileSizeBytes: number;
  durationSeconds: number;
  mimeType: string;
  status: RecordingStatus;
  jibriSessionId: string | null;
  recordedBy: string | null;
  hasFile: boolean;
  createdAt: string;
}

export interface WebhookEventDTO {
  id: string;
  source: 'PROSODY' | 'JIBRI' | 'JICOFO' | 'CUSTOM';
  eventType: string;
  roomSlug: string | null;
  payload: Record<string, unknown>;
  verified: boolean;
  processedOk: boolean;
  errorMessage: string | null;
  createdAt: string;
}

export interface JitsiSettingsDTO {
  jitsiDomain: string;
  jitsiProtocol: 'https' | 'http';
  xmppDomain: string;
  mucDomain: string;
  jwtEnabled: boolean;
  jwtAlg: JitsiJwtAlg;
  jwtAppId: string;
  jwtAppSecretMasked: string;
  jwtHasSecret: boolean;
  jwtKid: string;
  jwtHasPrivateKey: boolean;
  jwtTtlSeconds: number;
  recordingsDir: string;
  webhookSecretMasked: string;
  webhookHasSecret: boolean;
  defaultSimulationFallback: boolean;
  appPublicUrl: string;
  // TURN / STUN WebRTC relay settings
  turnEnabled: boolean;
  stunUrls: string;
  turnUrls: string;
  turnAuthType: TurnAuthType;
  turnUsername: string;
  turnCredentialMasked: string;
  turnHasCredential: boolean;
  turnTtlSeconds: number;
  useTurnUdp: boolean;
  forceTurnRelay: boolean;
  // Direct Jitsi module health endpoints (proxy-independent)
  jitsiWebUrl: string;
  prosodyUrl: string;
  jicofoUrl: string;
  jvbUrl: string;
}

export type JitsiModuleId = 'web' | 'prosody' | 'jicofo' | 'jvb' | 'turn';
export type JitsiModuleStatus = 'ok' | 'degraded' | 'down' | 'unconfigured';

export interface JitsiModuleMetric {
  label: string;
  value: string;
  tone?: 'neutral' | 'emerald' | 'amber' | 'rose';
}

export interface JitsiModuleHealthDTO {
  id: JitsiModuleId;
  name: string;
  role: string;
  status: JitsiModuleStatus;
  endpoint: string;
  latencyMs: number | null;
  version?: string | null;
  detail: string;
  metrics: JitsiModuleMetric[];
  checkedAt: string;
}

export interface JitsiModulesReportDTO {
  overallStatus: 'ok' | 'degraded' | 'down';
  healthyCount: number;
  totalCount: number;
  checkedAt: string;
  modules: JitsiModuleHealthDTO[];
}

export interface GroupRoleMapping {
  group: string;
  roleId: UserRole;
}

export interface RoomDefaultsDTO {
  lobbyEnabled: boolean;
  allowPublicJoin: boolean;
  maxParticipants: number;
  config: JitsiRoomConfig;
}

export interface OidcSettingsDTO {
  enabled: boolean;
  displayName: string;
  issuerUrl: string;
  clientId: string;
  clientSecretMasked: string;
  hasClientSecret: boolean;
  scopes: string;
  usernameClaim: string;
  nameClaim: string;
  groupsClaim: string;
  groupRoleMappings: GroupRoleMapping[];
  adminGroup: string;
  moderatorGroup: string;
  requiredGroup: string;
  defaultRole: UserRole;
  autoCreateUsers: boolean;
  syncRoleOnLogin: boolean;
  callbackUrl: string;
}

export interface LdapSettingsDTO {
  enabled: boolean;
  url: string;
  startTls: boolean;
  tlsRejectUnauthorized: boolean;
  bindDn: string;
  bindPasswordMasked: string;
  hasBindPassword: boolean;
  baseDn: string;
  userFilter: string;
  directBindDnTemplate: string;
  usernameAttribute: string;
  displayNameAttribute: string;
  emailAttribute: string;
  groupAttribute: string;
  groupSearchBaseDn: string;
  groupSearchFilter: string;
  groupRoleMappings: GroupRoleMapping[];
  adminGroup: string;
  moderatorGroup: string;
  requiredGroup: string;
  defaultRole: UserRole;
  autoCreateUsers: boolean;
  syncRoleOnLogin: boolean;
  timeoutMs: number;
}

export interface AuthSettingsDTO {
  localLoginEnabled: boolean;
  oidc: OidcSettingsDTO;
  ldap: LdapSettingsDTO;
}

export interface AuthProvidersPublicDTO {
  localEnabled: boolean;
  ldapEnabled: boolean;
  oidc: {
    enabled: boolean;
    displayName: string;
  };
}

export interface JoinTokenResponse {
  room: RoomDTO;
  jitsiDomain: string;
  jitsiProtocol: 'https' | 'http';
  roomName: string;
  jwt: string | null;
  jwtPayload: Record<string, unknown> | null;
  isModerator: boolean;
  displayName: string;
  email: string;
  configOverwrite: Record<string, unknown>;
  interfaceConfigOverwrite: Record<string, unknown>;
  effectiveConfig: JitsiRoomConfig;
  defaultSimulationFallback: boolean;
}

export interface AnalyticsOverviewDTO {
  totalCalls: number;
  activeCalls: number;
  totalDurationMinutes: number;
  avgDurationMinutes: number;
  totalUniqueParticipants: number;
  peakConcurrentParticipants: number;
  totalRecordings: number;
  recordingsStorageBytes: number;
  callsByDay: Array<{
    date: string;
    calls: number;
    minutes: number;
    participants: number;
  }>;
  topRooms: Array<{
    roomSlug: string;
    roomName: string;
    calls: number;
    totalMinutes: number;
    peakParticipants: number;
  }>;
}

export interface LiveParticipantState {
  id: string;
  displayName: string;
  role: 'moderator' | 'participant';
  audioMuted: boolean;
  videoMuted: boolean;
  handRaised: boolean;
  isLocal?: boolean;
  isDominantSpeaker?: boolean;
  joinedAt: string;
}

export interface KnockingParticipant {
  id: string;
  name: string;
  requestedAt: string;
}

export type PresenceStatus = 'ONLINE' | 'BUSY' | 'OFFLINE';
export type DirectCallMode = 'AUDIO' | 'VIDEO';
export type DirectCallStatus =
  | 'RINGING'
  | 'ACCEPTED'
  | 'DECLINED'
  | 'CANCELLED'
  | 'MISSED'
  | 'BUSY';

export interface ContactDTO {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: UserRole;
  roleName: string;
  roleColor: RoleColor;
  status: PresenceStatus;
  hasPush: boolean;
}

export interface PushConfigDTO {
  enabled: boolean;
  publicKey: string;
  subscriptionCount: number;
}

export interface DirectCallPeerDTO {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
}

export interface DirectCallDTO {
  id: string;
  roomId: string;
  roomSlug: string;
  mode: DirectCallMode;
  status: DirectCallStatus;
  caller: DirectCallPeerDTO;
  callee: DirectCallPeerDTO;
  createdAt: string;
  expiresAt: string;
}
