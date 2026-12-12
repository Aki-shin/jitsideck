import React, { useEffect, useState } from 'react';
import { Sliders, Video, Layout, Shield, Globe } from 'lucide-react';
import {
  DEFAULT_JITSI_CONFIG,
  slugifyRoomName,
  type JitsiRoomConfig,
  type RoomDefaultsDTO,
  type RoomDTO,
  type RoomType,
  type UserDTO,
} from '@jitsideck/shared';
import { useI18n } from '../../i18n';
import { Button, CopyButton, Input, Modal, Select, Switch } from '../ui/Primitives';
import { JitsiFeaturesTab, JitsiMediaTab, JitsiSecurityTab } from './JitsiConfigTabs';

type ModalTab = 'general' | 'media' | 'features' | 'security';

export interface RoomSavePayload {
  name: string;
  slug?: string;
  description: string;
  roomType: RoomType;
  presetId: null;
  password: string | null;
  lobbyEnabled: boolean;
  allowPublicJoin: boolean;
  maxParticipants: number;
  expiresInHours?: number;
  configOverride: JitsiRoomConfig;
  allowedUserIds: string[];
}

interface RoomSettingsModalProps {
  open: boolean;
  editingRoom: RoomDTO | null;
  roomDefaults?: RoomDefaultsDTO | null;
  users: UserDTO[];
  saving: boolean;
  onClose: () => void;
  onSubmit: (payload: RoomSavePayload) => Promise<void>;
}

export function RoomSettingsModal({
  open,
  editingRoom,
  roomDefaults,
  users,
  saving,
  onClose,
  onSubmit,
}: RoomSettingsModalProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<ModalTab>('general');

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [roomType, setRoomType] = useState<RoomType>('PERMANENT');
  const [password, setPassword] = useState('');
  const [lobbyEnabled, setLobbyEnabled] = useState(false);
  const [allowPublicJoin, setAllowPublicJoin] = useState(false);
  const [maxParticipants, setMaxParticipants] = useState(0);
  const [allowedUserIds, setAllowedUserIds] = useState<string[]>([]);
  const [cfg, setCfg] = useState<JitsiRoomConfig>({ ...DEFAULT_JITSI_CONFIG });

  useEffect(() => {
    if (!open) return;
    setTab('general');
    if (editingRoom) {
      const eff: JitsiRoomConfig = {
        ...DEFAULT_JITSI_CONFIG,
        ...(editingRoom.effectiveConfig ?? {}),
        toolbarButtons:
          editingRoom.effectiveConfig?.toolbarButtons ?? [...DEFAULT_JITSI_CONFIG.toolbarButtons],
      };
      setName(editingRoom.name);
      setSlug(editingRoom.slug);
      setDescription(editingRoom.description ?? '');
      setRoomType(editingRoom.roomType);
      setPassword(editingRoom.password ?? '');
      setLobbyEnabled(editingRoom.lobbyEnabled);
      setAllowPublicJoin(editingRoom.allowPublicJoin);
      setMaxParticipants(editingRoom.maxParticipants);
      setAllowedUserIds(editingRoom.allowedUserIds ?? []);
      setCfg(eff);
    } else {
      const baseCfg: JitsiRoomConfig = {
        ...DEFAULT_JITSI_CONFIG,
        ...(roomDefaults?.config ?? {}),
        toolbarButtons: roomDefaults?.config?.toolbarButtons
          ? [...roomDefaults.config.toolbarButtons]
          : [...DEFAULT_JITSI_CONFIG.toolbarButtons],
      };
      setName('');
      setSlug('');
      setDescription('');
      setRoomType('PERMANENT');
      setPassword('');
      setLobbyEnabled(roomDefaults?.lobbyEnabled ?? false);
      setAllowPublicJoin(roomDefaults?.allowPublicJoin ?? false);
      setMaxParticipants(roomDefaults?.maxParticipants ?? 0);
      setAllowedUserIds([]);
      setCfg(baseCfg);
    }
  }, [open, editingRoom, roomDefaults]);

  const setField = <K extends keyof JitsiRoomConfig>(key: K, value: JitsiRoomConfig[K]) => {
    setCfg((prev) => ({ ...prev, [key]: value }));
  };

  const toggleToolbarButton = (btn: string) => {
    setCfg((prev) => ({
      ...prev,
      toolbarButtons: prev.toolbarButtons.includes(btn)
        ? prev.toolbarButtons.filter((b) => b !== btn)
        : [...prev.toolbarButtons, btn],
    }));
  };

  const toggleAllowedUser = (uid: string) => {
    setAllowedUserIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
    );
  };

  const resetBrandColors = () => {
    setCfg((prev) => ({
      ...prev,
      themeBackground: DEFAULT_JITSI_CONFIG.themeBackground,
      themeSurface: DEFAULT_JITSI_CONFIG.themeSurface,
      themeAccent: DEFAULT_JITSI_CONFIG.themeAccent,
      themeText: DEFAULT_JITSI_CONFIG.themeText,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const maxP = Math.max(0, Number(maxParticipants) || 0);
    await onSubmit({
      name: name.trim(),
      slug: slug.trim() || undefined,
      description: description.trim(),
      roomType,
      presetId: null,
      password: password.trim() || null,
      lobbyEnabled,
      allowPublicJoin,
      maxParticipants: maxP,
      expiresInHours: roomType === 'TEMPORARY' ? 24 : undefined,
      configOverride: {
        ...cfg,
        enableLobby: lobbyEnabled,
        maxParticipants: maxP,
      },
      allowedUserIds,
    });
  };

  const directUrl = `${window.location.origin}/meeting/${slug || slugifyRoomName(name) || 'room'}`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingRoom ? editingRoom.name : t('New room')}
      maxWidth="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-900/[0.045] p-1 sm:grid-cols-4">
          {[
            { key: 'general', label: t('General'), icon: Sliders },
            { key: 'media', label: t('Video & Audio'), icon: Video },
            { key: 'features', label: t('Features & UI'), icon: Layout },
            { key: 'security', label: t('Access & Toolbar'), icon: Shield },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key as ModalTab)}
              className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition ${
                tab === item.key
                  ? 'bg-white text-slate-950 shadow-xs'
                  : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              <item.icon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          ))}
        </div>

        {tab === 'general' && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('Room name *')}
                </label>
                <Input
                  required
                  value={name}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setName(nextName);
                    if (!editingRoom) setSlug(slugifyRoomName(nextName));
                  }}
                  placeholder={t('e.g. Daily Standup')}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">{t('Type')}</label>
                <Select
                  value={roomType}
                  onChange={(e) => setRoomType(e.target.value as RoomType)}
                >
                  <option value="PERMANENT">{t('Permanent')}</option>
                  <option value="TEMPORARY">{t('Temporary')}</option>
                </Select>
              </div>
            </div>

            {roomType === 'TEMPORARY' && (
              <p className="text-xs text-slate-500">
                {t('Temporary rooms are automatically removed 15 minutes after the last participant leaves.')}
              </p>
            )}

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('Address (slug)')}
                </label>
                <Input
                  value={slug}
                  disabled={Boolean(editingRoom)}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="main-room"
                  className="font-mono"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('Guest password')}
                </label>
                <Input
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t('No password')}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('Limit (0 = unlimited)')}
                </label>
                <Input
                  type="number"
                  min={0}
                  max={1000}
                  value={maxParticipants}
                  onChange={(e) => setMaxParticipants(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="glass-subtle space-y-3 rounded-2xl p-4">
              <Switch
                checked={allowPublicJoin}
                onChange={setAllowPublicJoin}
                label={t('Direct join without sign-in')}
                description={t('Anyone can join as a guest via /meeting/{slug}', {
                  slug: slug || 'room',
                })}
              />
              {allowPublicJoin && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-sky-200/80 bg-sky-50/70 px-3 py-2 text-xs text-sky-900">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <Globe className="h-3.5 w-3.5 shrink-0 text-sky-600" />
                    <span className="truncate font-mono">{directUrl}</span>
                  </div>
                  <CopyButton value={directUrl} label={t('Copy')} size="xs" variant="secondary" />
                </div>
              )}

              <Switch
                checked={lobbyEnabled}
                onChange={setLobbyEnabled}
                label={t('Waiting room (Lobby)')}
                description={t('Guests wait for host approval')}
              />
              <Switch
                checked={cfg.startWithAudioMuted}
                onChange={(v) => setField('startWithAudioMuted', v)}
                label={t('Guests join with microphone muted')}
              />
              <Switch
                checked={cfg.startWithVideoMuted}
                onChange={(v) => setField('startWithVideoMuted', v)}
                label={t('Guests join with camera off')}
              />
            </div>

            {users.length > 0 && (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('Panel access (empty = visible to all)')}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {users.map((u) => {
                    const selected = allowedUserIds.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => toggleAllowedUser(u.id)}
                        className={`cursor-pointer rounded-xl border px-2.5 py-1 text-xs transition ${
                          selected
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-white/75 text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {u.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('Description (visible to guests)')}
              </label>
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('Short room description…')}
              />
            </div>
          </div>
        )}

        {tab === 'media' && <JitsiMediaTab cfg={cfg} setField={setField} />}

        {tab === 'features' && (
          <JitsiFeaturesTab
            cfg={cfg}
            setField={setField}
            onResetBrandColors={resetBrandColors}
          />
        )}

        {tab === 'security' && (
          <JitsiSecurityTab
            cfg={cfg}
            setField={setField}
            toggleToolbarButton={toggleToolbarButton}
          />
        )}

        <div className="flex justify-end gap-2 border-t border-slate-200/60 pt-3">
          <Button variant="secondary" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? t('Saving…') : editingRoom ? t('Save') : t('Create')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
