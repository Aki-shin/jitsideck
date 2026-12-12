// Custom Jitsi Meet config overrides for Self-Hosted Jitsi + JitsiDeck
// Mount into jitsi-web at /config/custom-config.js if you want global defaults

config.defaultLanguage = 'ru';
config.enableWelcomePage = false;
config.enableClosePage = false;
config.requireDisplayName = true;
config.enableNoisyMicDetection = true;
config.fileRecordingsEnabled = true;
config.liveStreamingEnabled = true;
config.prejoinConfig = {
  enabled: true,
};
config.breakoutRooms = {
  hideAddRoomButton: false,
  hideAutoAssignButton: false,
  hideJoinRoomButton: false,
};
config.whiteboard = {
  enabled: true,
};
