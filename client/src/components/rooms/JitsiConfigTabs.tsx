import React, { useRef, useState } from 'react';
import { Upload, RotateCcw, X } from 'lucide-react';
import {
  ALL_TOOLBAR_BUTTONS,
  DEFAULT_JITSI_CONFIG,
  type JitsiRoomConfig,
  type JitsiVideoCodec,
} from '@jitsideck/shared';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { useI18n } from '../../i18n';
import { Button, Input, Select, Switch } from '../ui/Primitives';

export const TOOLBAR_LABELS: Record<string, string> = {
  microphone: 'Microphone',
  camera: 'Camera',
  desktop: 'Screen share',
  chat: 'Chat',
  raisehand: 'Raise hand',
  'participants-pane': 'Participants',
  tileview: 'Tile view',
  fullscreen: 'Fullscreen',
  recording: 'Recording',
  livestreaming: 'Live stream',
  security: 'Security',
  whiteboard: 'Whiteboard',
  'select-background': 'Background',
  sharedvideo: 'Shared video',
  noisesuppression: 'Noise suppression',
  videoquality: 'Video quality',
  'mute-everyone': 'Mute all',
  'mute-video-everyone': 'Stop all cameras',
  'toggle-camera': 'Switch camera',
  filmstrip: 'Filmstrip',
  stats: 'Stats',
  closedcaptions: 'Captions',
  profile: 'Profile',
  invite: 'Invite',
  settings: 'Settings',
  shortcuts: 'Shortcuts',
  feedback: 'Feedback',
  download: 'Apps',
  help: 'Help',
  hangup: 'Hang up',
};

export const MINIMAL_TOOLBAR = [
  'microphone',
  'camera',
  'desktop',
  'chat',
  'participants-pane',
  'tileview',
  'settings',
  'hangup',
];

type SetFieldFn = <K extends keyof JitsiRoomConfig>(key: K, value: JitsiRoomConfig[K]) => void;

export function JitsiMediaTab({ cfg, setField }: { cfg: JitsiRoomConfig; setField: SetFieldFn }) {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">
            {t('Video resolution')}
          </label>
          <Select
            value={cfg.resolution}
            onChange={(e) =>
              setField('resolution', Number(e.target.value) as JitsiRoomConfig['resolution'])
            }
          >
            <option value={360}>{t('360p (low bandwidth)')}</option>
            <option value={480}>480p SD</option>
            <option value={720}>720p HD</option>
            <option value={1080}>1080p Full HD</option>
          </Select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">
            {t('Max video FPS')}
          </label>
          <Select
            value={cfg.maxFps}
            onChange={(e) =>
              setField('maxFps', Number(e.target.value) as JitsiRoomConfig['maxFps'])
            }
          >
            <option value={15}>15 FPS</option>
            <option value={24}>24 FPS</option>
            <option value={30}>{t('30 FPS (standard)')}</option>
            <option value={60}>{t('60 FPS (smooth)')}</option>
          </Select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">
            {t('Video codec')}
          </label>
          <Select
            value={cfg.videoCodec}
            onChange={(e) => setField('videoCodec', e.target.value as JitsiVideoCodec)}
          >
            <option value="VP9">{t('VP9 (recommended)')}</option>
            <option value="VP8">{t('VP8 (compatibility)')}</option>
            <option value="H264">{t('H.264 (hardware)')}</option>
            <option value="AV1">{t('AV1 (best compression)')}</option>
          </Select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">
            {t('Concurrent video streams (LastN)')}
          </label>
          <Select
            value={cfg.channelLastN}
            onChange={(e) => setField('channelLastN', Number(e.target.value))}
          >
            <option value={-1}>{t('Unlimited (-1)')}</option>
            <option value={2}>{t('2 streams')}</option>
            <option value={4}>{t('4 streams')}</option>
            <option value={8}>{t('8 streams')}</option>
            <option value={12}>{t('12 streams (optimal)')}</option>
            <option value={20}>{t('20 streams')}</option>
            <option value={25}>{t('25 streams')}</option>
          </Select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">
            {t('Audio bitrate (Opus)')}
          </label>
          <Select
            value={cfg.audioQualityOpusMaxBitrate}
            onChange={(e) => setField('audioQualityOpusMaxBitrate', Number(e.target.value))}
          >
            <option value={0}>{t('Auto')}</option>
            <option value={32000}>{t('32 kbps (low bandwidth)')}</option>
            <option value={64000}>{t('64 kbps (HD voice)')}</option>
            <option value={96000}>{t('96 kbps (high)')}</option>
            <option value={128000}>{t('128 kbps (studio)')}</option>
          </Select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">
            {t('Auto-mute mic after Nth participant (0 = off)')}
          </label>
          <Input
            type="number"
            min={0}
            max={200}
            value={cfg.startAudioMuted}
            onChange={(e) => setField('startAudioMuted', Math.max(0, Number(e.target.value)))}
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">
            {t('Auto-disable camera after Nth participant (0 = off)')}
          </label>
          <Input
            type="number"
            min={0}
            max={200}
            value={cfg.startVideoMuted}
            onChange={(e) => setField('startVideoMuted', Math.max(0, Number(e.target.value)))}
          />
        </div>
      </div>

      <div className="glass-subtle grid gap-3 rounded-2xl p-4 sm:grid-cols-2">
        <Switch
          checked={cfg.startAudioOnly}
          onChange={(v) => setField('startAudioOnly', v)}
          label={t('Audio only')}
          description={t('Disable video transmission')}
        />
        <Switch
          checked={cfg.startSilent}
          onChange={(v) => setField('startSilent', v)}
          label={t('Silent join')}
          description={t('No microphone and no incoming audio')}
        />
        <Switch
          checked={cfg.stereoAudio}
          onChange={(v) => setField('stereoAudio', v)}
          label={t('Stereo audio')}
          description={t('For music and studio-quality audio')}
        />
        <Switch
          checked={cfg.enableNoiseSuppression}
          onChange={(v) => setField('enableNoiseSuppression', v)}
          label={t('Noise suppression (NS)')}
        />
        <Switch
          checked={cfg.enableEchoCancellation}
          onChange={(v) => setField('enableEchoCancellation', v)}
          label={t('Echo cancellation (AEC)')}
        />
        <Switch
          checked={cfg.enableAutoGainControl}
          onChange={(v) => setField('enableAutoGainControl', v)}
          label={t('Auto gain control (AGC)')}
        />
        <Switch
          checked={cfg.enableNoisyMicDetection}
          onChange={(v) => setField('enableNoisyMicDetection', v)}
          label={t('Noisy mic detection')}
        />
        <Switch
          checked={cfg.enableNoAudioDetection}
          onChange={(v) => setField('enableNoAudioDetection', v)}
          label={t('No audio warning')}
        />
        <Switch
          checked={cfg.enableP2P}
          onChange={(v) => setField('enableP2P', v)}
          label={t('Direct P2P for 1-on-1')}
          description={t('Lowest latency without JVB load')}
        />
        <Switch
          checked={cfg.enableLayerSuspension}
          onChange={(v) => setField('enableLayerSuspension', v)}
          label={t('Suspend hidden video layers')}
          description={t('Saves bandwidth and CPU')}
        />
        <Switch
          checked={cfg.disableSimulcast}
          onChange={(v) => setField('disableSimulcast', v)}
          label={t('Disable Simulcast')}
          description={t('Single video stream instead of adaptive layers')}
        />
      </div>
    </div>
  );
}

export function JitsiFeaturesTab({
  cfg,
  setField,
  onResetBrandColors,
}: {
  cfg: JitsiRoomConfig;
  setField: SetFieldFn;
  onResetBrandColors: () => void;
}) {
  const { toast } = useToast();
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingBg, setUploadingBg] = useState(false);

  const handleUploadBackground = async (file: File) => {
    if (file.size > 5 * 1024 * 1024) {
      toast(t('File exceeds 5 MB'), 'error');
      return;
    }
    setUploadingBg(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error(t('Failed to read file')));
        reader.readAsDataURL(file);
      });
      const res = await api.post<{ url: string }>('/api/branding/upload', {
        filename: file.name,
        dataUrl,
      });
      setField('backgroundImageUrl', res.url);
      toast(t('Background image uploaded'), 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to upload image'), 'error');
    } finally {
      setUploadingBg(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">
            {t('Jitsi language')}
          </label>
          <Select
            value={cfg.defaultLanguage}
            onChange={(e) => setField('defaultLanguage', e.target.value)}
          >
            <option value="en">English</option>
            <option value="ru">{t('Russian')}</option>
            <option value="de">Deutsch</option>
            <option value="fr">Français</option>
            <option value="es">Español</option>
            <option value="uk">Ukrainian (UK)</option>
            <option value="kk">Kazakh (KK)</option>
          </Select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">
            {t('Tile view columns')}
          </label>
          <Select
            value={cfg.tileViewMaxColumns}
            onChange={(e) => setField('tileViewMaxColumns', Number(e.target.value))}
          >
            <option value={2}>{t('2 columns')}</option>
            <option value={3}>{t('3 columns')}</option>
            <option value={4}>{t('4 columns')}</option>
            <option value={5}>{t('5 columns')}</option>
            <option value={6}>{t('6 columns')}</option>
          </Select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">
            {t('Subject in Jitsi header')}
          </label>
          <Input
            value={cfg.subject}
            onChange={(e) => setField('subject', e.target.value)}
            placeholder={t('Uses room name by default')}
          />
        </div>
      </div>

      {/* Branded Room Background Image & Theme Colors */}
      <div className="glass-subtle space-y-3.5 rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-slate-800">{t('Room branding')}</div>
            <div className="text-[11px] text-slate-500">
              {t('Background image and Jitsi interface color theme')}
            </div>
          </div>
          <button
            type="button"
            onClick={onResetBrandColors}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white/80 px-2 py-1 text-[11px] text-slate-600 hover:text-slate-900"
          >
            <RotateCcw className="h-3 w-3" /> {t('Reset colors')}
          </button>
        </div>

        <div
          className="relative flex h-28 items-center justify-center overflow-hidden rounded-2xl border border-slate-900/10"
          style={{
            backgroundColor: cfg.themeBackground,
            backgroundImage: `url("${cfg.backgroundImageUrl.trim() || '/brand-bg.svg'}")`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
          }}
        >
          {cfg.showBrandLogo && (
            <img
              src="/brand-logo.svg?v=2"
              alt="JitsiDeck"
              className="pointer-events-none absolute left-3 top-2.5 h-6 w-6 opacity-95"
            />
          )}
          <div
            className="flex h-11 w-11 items-center justify-center rounded-full text-sm font-semibold shadow-md"
            style={{ backgroundColor: cfg.themeAccent, color: cfg.themeText }}
          >
            A
          </div>
          <div
            className="absolute bottom-2.5 flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 shadow-lg"
            style={{ backgroundColor: cfg.themeSurface }}
          >
            <span
              className="h-2.5 w-2.5 rounded-full opacity-80"
              style={{ backgroundColor: cfg.themeText }}
            />
            <span
              className="h-2.5 w-2.5 rounded-full opacity-55"
              style={{ backgroundColor: cfg.themeText }}
            />
            <span
              className="rounded-md px-2 py-0.5 text-[10px] font-medium"
              style={{ backgroundColor: cfg.themeAccent, color: cfg.themeText }}
            >
              {t('Join')}
            </span>
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-600">
            {t('Room background image')}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleUploadBackground(file);
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={uploadingBg}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{uploadingBg ? t('Uploading…') : t('Upload')}</span>
            </Button>
            <Input
              value={cfg.backgroundImageUrl}
              onChange={(e) => setField('backgroundImageUrl', e.target.value)}
              placeholder={t('Default branded background (or image URL)')}
              className="min-w-[180px] flex-1 text-xs"
            />
            {cfg.backgroundImageUrl && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                title={t('Restore default background')}
                onClick={() => setField('backgroundImageUrl', '')}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {(
            [
              { key: 'themeBackground', label: t('Canvas background') },
              { key: 'themeSurface', label: t('Panels & chat') },
              { key: 'themeAccent', label: t('Accent (buttons)') },
              { key: 'themeText', label: t('Text & icons') },
            ] as const
          ).map((item) => (
            <label
              key={item.key}
              className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200/80 bg-white/80 px-2.5 py-2 transition hover:bg-white"
            >
              <input
                type="color"
                value={cfg[item.key]}
                onChange={(e) => setField(item.key, e.target.value)}
                className="h-6 w-6 shrink-0 cursor-pointer rounded-md border-0 bg-transparent p-0"
              />
              <div className="min-w-0">
                <div className="truncate text-[11px] font-medium text-slate-700">{item.label}</div>
                <div className="font-mono text-[10px] uppercase text-slate-400">
                  {cfg[item.key]}
                </div>
              </div>
            </label>
          ))}
        </div>

        <Switch
          checked={cfg.showBrandLogo}
          onChange={(v) => setField('showBrandLogo', v)}
          label={t('Show JitsiDeck logo in call corner')}
        />
      </div>

      <div className="glass-subtle grid gap-3 rounded-2xl p-4 sm:grid-cols-2">
        <Switch
          checked={cfg.enableScreenSharing}
          onChange={(v) => setField('enableScreenSharing', v)}
          label={t('Screen sharing')}
        />
        <Switch
          checked={cfg.enableChat}
          onChange={(v) => setField('enableChat', v)}
          label={t('Chat')}
        />
        <Switch
          checked={cfg.disablePrivateChat}
          onChange={(v) => setField('disablePrivateChat', v)}
          label={t('Disable private chat')}
        />
        <Switch
          checked={cfg.enablePolls}
          onChange={(v) => setField('enablePolls', v)}
          label={t('Polls')}
        />
        <Switch
          checked={cfg.enableReactions}
          onChange={(v) => setField('enableReactions', v)}
          label={t('Reactions & sounds')}
        />
        <Switch
          checked={cfg.enableRaiseHand}
          onChange={(v) => setField('enableRaiseHand', v)}
          label={t('Raise hand')}
        />
        <Switch
          checked={cfg.enableWhiteboard}
          onChange={(v) => setField('enableWhiteboard', v)}
          label={t('Whiteboard')}
        />
        <Switch
          checked={cfg.enableVirtualBackground}
          onChange={(v) => setField('enableVirtualBackground', v)}
          label={t('Virtual background / blur')}
        />
        <Switch
          checked={cfg.enableSharedVideo}
          onChange={(v) => setField('enableSharedVideo', v)}
          label={t('Shared video')}
        />
        <Switch
          checked={cfg.enableRecording}
          onChange={(v) => setField('enableRecording', v)}
          label={t('Local recording (in browser)')}
        />
        <Switch
          checked={cfg.enableLiveStreaming}
          onChange={(v) => setField('enableLiveStreaming', v)}
          label={t('Live streaming')}
        />
        <Switch
          checked={cfg.enableShortcuts}
          onChange={(v) => setField('enableShortcuts', v)}
          label={t('Keyboard shortcuts')}
        />
        <Switch
          checked={cfg.startInTileView}
          onChange={(v) => setField('startInTileView', v)}
          label={t('Start in tile view')}
        />
      </div>

      <div className="glass-subtle grid gap-3 rounded-2xl p-4 sm:grid-cols-2">
        <Switch
          checked={cfg.toolbarAlwaysVisible}
          onChange={(v) => setField('toolbarAlwaysVisible', v)}
          label={t('Toolbar always visible')}
        />
        <Switch
          checked={cfg.hideConferenceSubject}
          onChange={(v) => setField('hideConferenceSubject', v)}
          label={t('Hide room title in Jitsi')}
        />
        <Switch
          checked={cfg.hideConferenceTimer}
          onChange={(v) => setField('hideConferenceTimer', v)}
          label={t('Hide call timer')}
        />
        <Switch
          checked={cfg.hideParticipantsStats}
          onChange={(v) => setField('hideParticipantsStats', v)}
          label={t('Hide connection stats')}
        />
        <Switch
          checked={cfg.disableSelfView}
          onChange={(v) => setField('disableSelfView', v)}
          label={t('Hide self view')}
        />
      </div>
    </div>
  );
}

export function JitsiSecurityTab({
  cfg,
  setField,
  toggleToolbarButton,
}: {
  cfg: JitsiRoomConfig;
  setField: SetFieldFn;
  toggleToolbarButton: (btn: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <div className="glass-subtle grid gap-3 rounded-2xl p-4 sm:grid-cols-2">
        <Switch
          checked={cfg.prejoinPageEnabled}
          onChange={(v) => setField('prejoinPageEnabled', v)}
          label={t('Device check screen (Prejoin)')}
        />
        <Switch
          checked={cfg.requireDisplayName}
          onChange={(v) => setField('requireDisplayName', v)}
          label={t('Require display name')}
        />
        <Switch
          checked={cfg.disableRemoteMute}
          onChange={(v) => setField('disableRemoteMute', v)}
          label={t('Disable remote mute')}
        />
        <Switch
          checked={cfg.hideLobbyButton}
          onChange={(v) => setField('hideLobbyButton', v)}
          label={t('Hide lobby button in Jitsi')}
        />
        <Switch
          checked={cfg.disableProfile}
          onChange={(v) => setField('disableProfile', v)}
          label={t('Hide profile settings')}
        />
        <Switch
          checked={cfg.disableInviteFunctions}
          onChange={(v) => setField('disableInviteFunctions', v)}
          label={t('Hide Jitsi invite controls')}
        />
        <Switch
          checked={cfg.enableInsecureRoomNameWarning}
          onChange={(v) => setField('enableInsecureRoomNameWarning', v)}
          label={t('Insecure room name warning')}
        />
        <Switch
          checked={cfg.enableClosePage}
          onChange={(v) => setField('enableClosePage', v)}
          label={t('Post-call close screen')}
        />
      </div>

      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-medium text-slate-600">
            {t('Jitsi toolbar buttons ({selected}/{total})', {
              selected: cfg.toolbarButtons.length,
              total: ALL_TOOLBAR_BUTTONS.length,
            })}
          </label>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setField('toolbarButtons', [...MINIMAL_TOOLBAR])}
              className="cursor-pointer rounded-lg border border-slate-200 bg-white/80 px-2 py-0.5 text-[11px] text-slate-600 hover:text-slate-900"
            >
              {t('Minimal')}
            </button>
            <button
              type="button"
              onClick={() =>
                setField('toolbarButtons', [...DEFAULT_JITSI_CONFIG.toolbarButtons])
              }
              className="cursor-pointer rounded-lg border border-slate-200 bg-white/80 px-2 py-0.5 text-[11px] text-slate-600 hover:text-slate-900"
            >
              {t('Default')}
            </button>
            <button
              type="button"
              onClick={() => setField('toolbarButtons', [...ALL_TOOLBAR_BUTTONS])}
              className="cursor-pointer rounded-lg border border-slate-200 bg-white/80 px-2 py-0.5 text-[11px] text-slate-600 hover:text-slate-900"
            >
              {t('All')}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 rounded-2xl border border-slate-200/80 bg-white/60 p-3">
          {ALL_TOOLBAR_BUTTONS.map((btn) => {
            const active = cfg.toolbarButtons.includes(btn);
            return (
              <button
                key={btn}
                type="button"
                onClick={() => toggleToolbarButton(btn)}
                className={`cursor-pointer rounded-xl border px-2.5 py-1 text-xs transition ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white/80 text-slate-500 hover:text-slate-900'
                }`}
              >
                {t(TOOLBAR_LABELS[btn] ?? btn)}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
