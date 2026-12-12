import React, { useCallback, useEffect, useState } from 'react';
import { Activity, RefreshCw, Save, SlidersHorizontal, RotateCcw } from 'lucide-react';
import type {
  JitsiModuleHealthDTO,
  JitsiModulesReportDTO,
  JitsiModuleStatus,
  JitsiSettingsDTO,
} from '@jitsideck/shared';
import { api } from '../../api/client';
import { invalidateCache } from '../../api/cache';
import { useToast } from '../../context/ToastContext';
import { useI18n } from '../../i18n';
import { Badge, Button, Card, Input, cn } from '../ui/Primitives';

interface JitsiModulesCardProps {
  settings: JitsiSettingsDTO | null;
  canEdit: boolean;
  refreshNonce?: number;
  onSettingsUpdated?: (settings: JitsiSettingsDTO) => void;
}

const DEFAULT_ENDPOINTS = {
  jitsiWebUrl: 'http://jitsi-web:80',
  prosodyUrl: 'http://jitsi-prosody:5280',
  jicofoUrl: 'http://jitsi-jicofo:8888',
  jvbUrl: 'http://jitsi-jvb:8080',
};

function statusBadgeTone(
  status: JitsiModuleStatus,
): 'emerald' | 'amber' | 'rose' | 'slate' {
  if (status === 'ok') return 'emerald';
  if (status === 'degraded') return 'amber';
  if (status === 'down') return 'rose';
  return 'slate';
}

function statusDotClass(status: JitsiModuleStatus): string {
  if (status === 'ok') return 'bg-emerald-500';
  if (status === 'degraded') return 'bg-amber-500';
  if (status === 'down') return 'bg-rose-500';
  return 'bg-slate-300';
}

function metricPillClass(tone?: 'neutral' | 'emerald' | 'amber' | 'rose'): string {
  if (tone === 'emerald') return 'bg-emerald-500/10 text-emerald-800 border-emerald-200/70';
  if (tone === 'amber') return 'bg-amber-500/12 text-amber-800 border-amber-200/80';
  if (tone === 'rose') return 'bg-rose-500/10 text-rose-700 border-rose-200/80';
  return 'bg-slate-900/[0.04] text-slate-600 border-slate-200/70';
}

function formatTime(iso: string, locale: 'en' | 'ru'): string {
  try {
    return new Date(iso).toLocaleTimeString(locale === 'ru' ? 'ru-RU' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return '';
  }
}

export function JitsiModulesCard({
  settings,
  canEdit,
  refreshNonce = 0,
  onSettingsUpdated,
}: JitsiModulesCardProps) {
  const { toast } = useToast();
  const { locale, t } = useI18n();
  const [report, setReport] = useState<JitsiModulesReportDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showEndpoints, setShowEndpoints] = useState(false);
  const [savingEndpoints, setSavingEndpoints] = useState(false);

  const [jitsiWebUrl, setJitsiWebUrl] = useState(DEFAULT_ENDPOINTS.jitsiWebUrl);
  const [prosodyUrl, setProsodyUrl] = useState(DEFAULT_ENDPOINTS.prosodyUrl);
  const [jicofoUrl, setJicofoUrl] = useState(DEFAULT_ENDPOINTS.jicofoUrl);
  const [jvbUrl, setJvbUrl] = useState(DEFAULT_ENDPOINTS.jvbUrl);

  useEffect(() => {
    if (!settings) return;
    setJitsiWebUrl(settings.jitsiWebUrl ?? '');
    setProsodyUrl(settings.prosodyUrl ?? '');
    setJicofoUrl(settings.jicofoUrl ?? '');
    setJvbUrl(settings.jvbUrl ?? '');
  }, [settings]);

  const loadModules = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) setRefreshing(true);
      try {
        const qs = forceRefresh ? '?refresh=1' : '';
        const data = await api.get<JitsiModulesReportDTO>(`/api/settings/modules${qs}`);
        setReport(data);
        window.dispatchEvent(new CustomEvent('jitsideck:modules-updated', { detail: data }));
      } catch (err) {
        if (forceRefresh) {
          toast(
            err instanceof Error ? err.message : t('Failed to check Jitsi modules'),
            'error',
          );
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [toast, t],
  );

  useEffect(() => {
    void loadModules(refreshNonce > 0);
  }, [loadModules, refreshNonce]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadModules(false);
      }
    }, 15_000);
    return () => clearInterval(timer);
  }, [loadModules]);

  const handleSaveEndpoints = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setSavingEndpoints(true);
    try {
      const res = await api.patch<{ settings: JitsiSettingsDTO }>('/api/settings', {
        jitsiWebUrl: jitsiWebUrl.trim(),
        prosodyUrl: prosodyUrl.trim(),
        jicofoUrl: jicofoUrl.trim(),
        jvbUrl: jvbUrl.trim(),
      });
      invalidateCache('/api/settings');
      onSettingsUpdated?.(res.settings);
      toast(t('Module endpoints saved'), 'success');
      await loadModules(true);
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to save endpoints'), 'error');
    } finally {
      setSavingEndpoints(false);
    }
  };

  const statusLabel = (status: JitsiModuleStatus): string => {
    if (status === 'ok') return 'OK';
    if (status === 'degraded') return t('Warning');
    if (status === 'down') return t('Down');
    return t('Off');
  };

  const overallTone = !report
    ? 'slate'
    : report.overallStatus === 'ok'
      ? 'emerald'
      : report.overallStatus === 'degraded'
        ? 'amber'
        : 'rose';

  const overallText = !report
    ? t('Checking…')
    : report.overallStatus === 'ok'
      ? t('{ok}/{total} healthy', { ok: report.healthyCount, total: report.totalCount })
      : report.overallStatus === 'degraded'
        ? t('Warning · {ok}/{total}', { ok: report.healthyCount, total: report.totalCount })
        : t('Issue · {ok}/{total}', { ok: report.healthyCount, total: report.totalCount });

  return (
    <Card className="p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-900/5 text-slate-700">
            <Activity className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">{t('Jitsi Modules')}</h2>
              <Badge tone={overallTone}>{overallText}</Badge>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {t('Direct health monitoring without reverse proxy dependency')}
              {report?.checkedAt ? ` · ${formatTime(report.checkedAt, locale)}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {canEdit && (
            <Button
              size="sm"
              variant={showEndpoints ? 'primary' : 'secondary'}
              onClick={() => setShowEndpoints((v) => !v)}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>{t('Endpoints')}</span>
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void loadModules(true)}
            disabled={refreshing}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', (refreshing || loading) && 'animate-spin')} />
            <span>{t('Refresh')}</span>
          </Button>
        </div>
      </div>

      {/* Module rows */}
      <div className="mt-4 divide-y divide-slate-900/[0.06] overflow-hidden rounded-2xl border border-slate-900/[0.06] bg-white/55">
        {loading && !report ? (
          <div className="px-4 py-5 text-center text-xs text-slate-500">
            {t('Checking Jitsi module status…')}
          </div>
        ) : (
          (report?.modules ?? []).map((mod: JitsiModuleHealthDTO) => (
            <div key={mod.id} className="px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={cn(
                      'h-2 w-2 shrink-0 rounded-full',
                      statusDotClass(mod.status),
                    )}
                  />
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-sm font-medium text-slate-900">{mod.name}</span>
                    {mod.version && (
                      <span className="font-mono text-[11px] text-slate-400">
                        v{mod.version}
                      </span>
                    )}
                    <span className="text-xs text-slate-500">{t(mod.role)}</span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {mod.latencyMs !== null && (
                    <span className="tabular-nums text-xs text-slate-500">
                      {mod.latencyMs} {t('ms')}
                    </span>
                  )}
                  <Badge tone={statusBadgeTone(mod.status)}>{statusLabel(mod.status)}</Badge>
                </div>
              </div>

              {(mod.metrics.length > 0 || mod.status !== 'ok') && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-4">
                  {mod.metrics.map((m, idx) => (
                    <span
                      key={`${mod.id}-${idx}`}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] tabular-nums',
                        metricPillClass(m.tone),
                      )}
                    >
                      <span className="opacity-75">{t(m.label)}:</span>
                      <span className="font-medium">{t(m.value)}</span>
                    </span>
                  ))}

                  {mod.status !== 'ok' && (
                    <span
                      className={cn(
                        'text-xs',
                        mod.status === 'down'
                          ? 'text-rose-700'
                          : mod.status === 'degraded'
                            ? 'text-amber-800'
                            : 'text-slate-500',
                      )}
                    >
                      {t(mod.detail)}
                      {mod.endpoint && mod.status === 'down' ? (
                        <span className="ml-1.5 font-mono text-[11px] text-slate-400">
                          ({mod.endpoint})
                        </span>
                      ) : null}
                    </span>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Collapsible direct module endpoints editor */}
      {showEndpoints && canEdit && (
        <form
          onSubmit={handleSaveEndpoints}
          className="mt-4 space-y-3 rounded-2xl border border-slate-900/[0.06] bg-white/60 p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800">
              {t('Internal module endpoints (HTTP / HTTPS)')}
            </span>
            <button
              type="button"
              onClick={() => {
                setJitsiWebUrl(DEFAULT_ENDPOINTS.jitsiWebUrl);
                setProsodyUrl(DEFAULT_ENDPOINTS.prosodyUrl);
                setJicofoUrl(DEFAULT_ENDPOINTS.jicofoUrl);
                setJvbUrl(DEFAULT_ENDPOINTS.jvbUrl);
              }}
              className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-slate-500 transition hover:text-slate-900"
            >
              <RotateCcw className="h-3 w-3" />
              <span>{t('Reset to defaults')}</span>
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Jitsi Web
              </label>
              <Input
                value={jitsiWebUrl}
                onChange={(e) => setJitsiWebUrl(e.target.value)}
                placeholder="http://jitsi-web:80"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Prosody (HTTP :5280)
              </label>
              <Input
                value={prosodyUrl}
                onChange={(e) => setProsodyUrl(e.target.value)}
                placeholder="http://jitsi-prosody:5280"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Jicofo (REST :8888)
              </label>
              <Input
                value={jicofoUrl}
                onChange={(e) => setJicofoUrl(e.target.value)}
                placeholder="http://jitsi-jicofo:8888"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                JVB (Colibri/Metrics :8080)
              </label>
              <Input
                value={jvbUrl}
                onChange={(e) => setJvbUrl(e.target.value)}
                placeholder="http://jitsi-jvb:8080"
              />
            </div>
          </div>

          <p className="text-[11px] text-slate-500">
            {t('Direct network addresses of your Jitsi services — reverse proxy is bypassed. Leave a field blank to disable monitoring for that module (Jitsi Web falls back to the domain below).')}
          </p>

          <div className="flex justify-end">
            <Button size="sm" type="submit" disabled={savingEndpoints}>
              <Save className="h-3.5 w-3.5" />
              <span>{savingEndpoints ? t('Saving…') : t('Save endpoints')}</span>
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
