import React, { useEffect, useState } from 'react';
import { Sliders, Video, Layout, Shield, Save, RotateCcw } from 'lucide-react';
import {
  DEFAULT_JITSI_CONFIG,
  type JitsiRoomConfig,
  type RoomDefaultsDTO,
} from '@jitsideck/shared';
import { api } from '../../api/client';
import { invalidateCache } from '../../api/cache';
import { useToast } from '../../context/ToastContext';
import { useI18n } from '../../i18n';
import { Button, Card, Input, Switch } from '../ui/Primitives';
import { JitsiFeaturesTab, JitsiMediaTab, JitsiSecurityTab } from '../rooms/JitsiConfigTabs';

type DefaultsTab = 'general' | 'media' | 'features' | 'security';

export function DefaultRoomSettingsPanel() {
  const { toast } = useToast();
  const { t } = useI18n();
  const [tab, setTab] = useState<DefaultsTab>('general');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);

  const [lobbyEnabled, setLobbyEnabled] = useState(false);
  const [allowPublicJoin, setAllowPublicJoin] = useState(false);
  const [maxParticipants, setMaxParticipants] = useState(0);
  const [cfg, setCfg] = useState<JitsiRoomConfig>({
    ...DEFAULT_JITSI_CONFIG,
    toolbarButtons: [...DEFAULT_JITSI_CONFIG.toolbarButtons],
  });

  const hydrate = (d: RoomDefaultsDTO) => {
    setLobbyEnabled(d.lobbyEnabled);
    setAllowPublicJoin(d.allowPublicJoin);
    setMaxParticipants(d.maxParticipants);
    setCfg({
      ...DEFAULT_JITSI_CONFIG,
      ...(d.config ?? {}),
      toolbarButtons: d.config?.toolbarButtons ?? [...DEFAULT_JITSI_CONFIG.toolbarButtons],
    });
  };

  useEffect(() => {
    api
      .get<{ defaults: RoomDefaultsDTO }>('/api/settings/room-defaults')
      .then((res) => hydrate(res.defaults))
      .catch((err) =>
        toast(err instanceof Error ? err.message : t('Failed to load room defaults'), 'error'),
      )
      .finally(() => setLoading(false));
  }, [toast, t]);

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

  const resetBrandColors = () => {
    setCfg((prev) => ({
      ...prev,
      themeBackground: DEFAULT_JITSI_CONFIG.themeBackground,
      themeSurface: DEFAULT_JITSI_CONFIG.themeSurface,
      themeAccent: DEFAULT_JITSI_CONFIG.themeAccent,
      themeText: DEFAULT_JITSI_CONFIG.themeText,
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const maxP = Math.max(0, Number(maxParticipants) || 0);
      const res = await api.patch<{ defaults: RoomDefaultsDTO }>('/api/settings/room-defaults', {
        lobbyEnabled,
        allowPublicJoin,
        maxParticipants: maxP,
        config: {
          ...cfg,
          enableLobby: lobbyEnabled,
          maxParticipants: maxP,
        },
      });
      hydrate(res.defaults);
      invalidateCache('/api/settings/room-defaults');
      toast(t('Default room settings saved'), 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to save'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleResetAll = async () => {
    if (!window.confirm(t('Reset default room settings to factory values?'))) return;
    setResetting(true);
    try {
      const res = await api.post<{ defaults: RoomDefaultsDTO }>(
        '/api/settings/room-defaults/reset',
        {},
      );
      hydrate(res.defaults);
      invalidateCache('/api/settings/room-defaults');
      toast(t('Default settings reset'), 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to reset'), 'error');
    } finally {
      setResetting(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-2xl py-10 text-center text-sm text-slate-400">
        {t('Loading default room settings…')}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {t('Default Room')}
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {t('Applied to quick calls and pre-filled when creating new rooms')}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={resetting}
          onClick={() => void handleResetAll()}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>{resetting ? t('Resetting…') : t('Reset')}</span>
        </Button>
      </div>

      <Card className="p-6">
        <form onSubmit={handleSave} className="space-y-5">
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
                onClick={() => setTab(item.key as DefaultsTab)}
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
              <div className="max-w-xs">
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  {t('Participant limit (0 = unlimited)')}
                </label>
                <Input
                  type="number"
                  min={0}
                  max={1000}
                  value={maxParticipants}
                  onChange={(e) => setMaxParticipants(Math.max(0, Number(e.target.value)))}
                />
              </div>

              <div className="glass-subtle space-y-3 rounded-2xl p-4">
                <Switch
                  checked={allowPublicJoin}
                  onChange={setAllowPublicJoin}
                  label={t('Direct join without sign-in')}
                  description={t('New rooms and quick calls are immediately accessible to guests via /meeting/...')}
                />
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

          <div className="flex justify-end border-t border-slate-200/70 pt-4">
            <Button type="submit" disabled={saving}>
              <Save className="h-4 w-4" />
              <span>{saving ? t('Saving…') : t('Save defaults')}</span>
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
