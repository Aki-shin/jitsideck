import React, { useCallback, useEffect, useState } from 'react';
import { Shield, Plus, Pencil, Trash2, Lock, Users } from 'lucide-react';
import {
  DEFAULT_MEMBER_PERMISSIONS,
  type RoleColor,
  type RoleDTO,
  type RolePermissions,
} from '@jitsideck/shared';
import { api } from '../../api/client';
import { invalidateCache } from '../../api/cache';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { localizeRoleDescription, localizeRoleName, useI18n } from '../../i18n';
import { Badge, Button, Card, Input, Modal, Switch } from '../ui/Primitives';

const COLOR_OPTIONS: Array<{ value: RoleColor; label: string; dot: string }> = [
  { value: 'indigo', label: 'Graphite', dot: 'bg-slate-800' },
  { value: 'cyan', label: 'Sky', dot: 'bg-sky-500' },
  { value: 'emerald', label: 'Emerald', dot: 'bg-emerald-500' },
  { value: 'amber', label: 'Amber', dot: 'bg-amber-500' },
  { value: 'rose', label: 'Ruby', dot: 'bg-rose-500' },
  { value: 'slate', label: 'Slate', dot: 'bg-slate-400' },
];

const PERMISSION_META: Array<{
  key: keyof RolePermissions;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    key: 'canCreateRooms',
    label: 'Create & edit own rooms',
    shortLabel: 'Own rooms',
    description: 'Start quick calls, create and configure own rooms',
  },
  {
    key: 'canModerateRooms',
    label: 'Host privileges in Jitsi calls',
    shortLabel: 'Jitsi host',
    description: 'Join as moderator and generate guest links',
  },
  {
    key: 'canCreateModeratorInvites',
    label: 'Create host invite links',
    shortLabel: 'Host invites',
    description: 'Generate invite links granting external users host privileges',
  },
  {
    key: 'canDeleteAnyRoom',
    label: 'Manage all rooms',
    shortLabel: 'All rooms',
    description: 'Access any private room, edit and delete other users’ rooms',
  },
  {
    key: 'canManageUsers',
    label: 'Manage users',
    shortLabel: 'Users',
    description: 'Create, edit, disable, and delete user accounts',
  },
  {
    key: 'canManageRoles',
    label: 'Manage roles',
    shortLabel: 'Roles',
    description: 'Create roles, edit permission sets, and remove custom roles',
  },
  {
    key: 'canManageSettings',
    label: 'Jitsi Server, SSO & LDAP settings',
    shortLabel: 'Server & SSO',
    description: 'Modify Jitsi server, Prosody JWT, TURN/STUN, OIDC, and LDAP settings',
  },
];

const LOCKED_ADMIN_KEYS: Array<keyof RolePermissions> = [
  'canManageUsers',
  'canManageRoles',
  'canManageSettings',
];

export function RolesSettingsPanel() {
  const { refreshUser } = useAuth();
  const { toast } = useToast();
  const { t } = useI18n();

  const [roles, setRoles] = useState<RoleDTO[]>([]);
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<RoleDTO | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState<RoleColor>('cyan');
  const [perms, setPerms] = useState<RolePermissions>({ ...DEFAULT_MEMBER_PERMISSIONS });
  const [saving, setSaving] = useState(false);

  const loadRoles = useCallback(async () => {
    try {
      const res = await api.get<{ roles: RoleDTO[] }>('/api/roles');
      setRoles(res.roles);
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to load roles'), 'error');
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => {
    void loadRoles();
  }, [loadRoles]);

  const openCreate = () => {
    setEditing(null);
    setCode('');
    setName('');
    setDescription('');
    setColor('emerald');
    setPerms({
      ...DEFAULT_MEMBER_PERMISSIONS,
      canCreateRooms: true,
      canModerateRooms: true,
    });
    setModalOpen(true);
  };

  const openEdit = (role: RoleDTO) => {
    setEditing(role);
    setCode(role.id);
    setName(localizeRoleName(role.id, role.name, t));
    setDescription(localizeRoleDescription(role.id, role.description, t));
    setColor(role.color);
    setPerms({ ...role.permissions });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await api.patch(`/api/roles/${encodeURIComponent(editing.id)}`, {
          name: name.trim(),
          description: description.trim(),
          color,
          permissions: perms,
        });
        toast(t('Role "{name}" updated', { name: name.trim() }), 'success');
      } else {
        await api.post('/api/roles', {
          ...(code.trim() ? { id: code.trim() } : {}),
          name: name.trim(),
          description: description.trim(),
          color,
          permissions: perms,
        });
        toast(t('Role "{name}" created', { name: name.trim() }), 'success');
      }
      setModalOpen(false);
      invalidateCache('/api/roles');
      invalidateCache('/api/users');
      await loadRoles();
      void refreshUser();
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to save role'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (role: RoleDTO) => {
    const displayName = localizeRoleName(role.id, role.name, t);
    if (!window.confirm(t('Delete role "{name}" ({id})?', { name: displayName, id: role.id }))) {
      return;
    }
    try {
      await api.delete(`/api/roles/${encodeURIComponent(role.id)}`);
      toast(t('Role deleted'), 'success');
      invalidateCache('/api/roles');
      await loadRoles();
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to delete role'), 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{t('Roles')}</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {t('Configure permission sets for users and SSO / LDAP groups')}
          </p>
        </div>
        <Button onClick={openCreate}>
          <Plus className="h-4 w-4" />
          <span>{t('Create role')}</span>
        </Button>
      </div>

      {loading ? (
        <Card className="p-8 text-center text-sm text-slate-400">{t('Loading roles…')}</Card>
      ) : (
        <div className="space-y-3">
          {roles.map((role) => {
            const activePerms = PERMISSION_META.filter((p) => role.permissions[p.key]);
            const displayName = localizeRoleName(role.id, role.name, t);
            const displayDesc = localizeRoleDescription(role.id, role.description, t);
            return (
              <Card key={role.id} className="p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={role.color}>{displayName}</Badge>
                      <span className="rounded-lg bg-slate-900/[0.045] px-2 py-0.5 font-mono text-[11px] text-slate-500">
                        {role.id}
                      </span>
                      {role.isSystem && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                          <Lock className="h-3 w-3" /> {t('System')}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                        <Users className="h-3 w-3 text-slate-400" />
                        <span className="tabular-nums">{role.usersCount ?? 0}</span>
                      </span>
                    </div>

                    {displayDesc && (
                      <p className="text-xs leading-relaxed text-slate-500">{displayDesc}</p>
                    )}

                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {activePerms.length > 0 ? (
                        activePerms.map((p) => (
                          <span
                            key={p.key}
                            className="rounded-lg border border-slate-200/80 bg-white/75 px-2 py-0.5 text-[11px] font-medium text-slate-700"
                          >
                            {t(p.shortLabel)}
                          </span>
                        ))
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          {t('Join accessible rooms only')}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      size="xs"
                      variant="ghost"
                      title={t('Edit role')}
                      onClick={() => openEdit(role)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    {!role.isSystem && (
                      <Button
                        size="xs"
                        variant="ghost"
                        title={t('Delete role')}
                        className="hover:text-rose-600"
                        onClick={() => void handleDelete(role)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editing
            ? t('Role: {name}', { name: localizeRoleName(editing.id, editing.name, t) })
            : t('New role')
        }
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">{t('Name *')}</label>
              <Input
                required
                minLength={2}
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('e.g. Speaker')}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {t('Code (auto if empty)')}
              </label>
              <Input
                disabled={Boolean(editing)}
                maxLength={32}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="SPEAKER"
                className="font-mono uppercase"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              {t('Description')}
            </label>
            <Input
              maxLength={240}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('Who this role is intended for')}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-600">
              {t('Badge color')}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {COLOR_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setColor(opt.value)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                    color === opt.value
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-white/75 text-slate-700 hover:bg-white'
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${opt.dot}`} />
                  <span>{t(opt.label)}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-600">{t('Permissions')}</label>
            <div className="glass-subtle space-y-3 rounded-2xl p-4">
              {PERMISSION_META.map((item) => {
                const locked = editing?.id === 'ADMIN' && LOCKED_ADMIN_KEYS.includes(item.key);
                return (
                  <Switch
                    key={item.key}
                    disabled={locked}
                    checked={locked ? true : perms[item.key]}
                    onChange={(v) => setPerms((prev) => ({ ...prev, [item.key]: v }))}
                    label={t(item.label)}
                    description={t(item.description)}
                  />
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={saving}>
              <Shield className="h-4 w-4" />
              <span>{saving ? t('Saving…') : t('Save')}</span>
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
