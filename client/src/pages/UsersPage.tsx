import React, { useEffect, useState } from 'react';
import { Users, Plus, Pencil, Trash2 } from 'lucide-react';
import type { RoleDTO, UserDTO, UserRole } from '@jitsideck/shared';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { localizeRoleName, useI18n } from '../i18n';
import { Badge, Button, Card, Input, Modal, PasswordInput, Select, Switch } from '../components/ui/Primitives';

export function UsersPage() {
  const { user: currentUser, refreshUser } = useAuth();
  const { toast } = useToast();
  const { t } = useI18n();

  const [users, setUsers] = useState<UserDTO[]>([]);
  const [roles, setRoles] = useState<RoleDTO[]>([]);
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<UserDTO | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('MEMBER');
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadUsers = async () => {
    try {
      const [uRes, rRes] = await Promise.all([
        api.get<{ users: UserDTO[] }>('/api/users'),
        api.get<{ roles: RoleDTO[] }>('/api/roles'),
      ]);
      setUsers(uRes.users);
      setRoles(rRes.roles);
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to load users'), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadUsers();
  }, []);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setEmail('');
    setPassword('');
    setRole('MODERATOR');
    setIsActive(true);
    setModalOpen(true);
  };

  const openEdit = (u: UserDTO) => {
    setEditing(u);
    setName(u.name);
    setEmail(u.email);
    setPassword('');
    setRole(u.role);
    setIsActive(u.isActive);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        const isSelf = editing.id === currentUser?.id;
        await api.patch(`/api/users/${editing.id}`, {
          name,
          role,
          isActive,
          ...(password ? { password } : {}),
        });
        toast(
          password
            ? t('User "{login}" updated, password changed', { login: editing.email })
            : t('User updated'),
          'success',
        );
        if (isSelf) {
          void refreshUser();
        }
      } else {
        await api.post('/api/users', {
          name,
          email,
          password,
          role,
        });
        toast(t('User created'), 'success');
      }
      setModalOpen(false);
      await loadUsers();
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to save'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (u: UserDTO) => {
    if (!window.confirm(t('Delete user {name}?', { name: u.name }))) return;
    try {
      await api.delete(`/api/users/${u.id}`);
      toast(t('User deleted'), 'success');
      await loadUsers();
    } catch (err) {
      toast(err instanceof Error ? err.message : t('Failed to delete'), 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{t('Users')}</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            {t('Manage user accounts and access roles')}
          </p>
        </div>
        <Button onClick={openCreate}>
          <Plus className="h-4 w-4" />
          <span>{t('Add')}</span>
        </Button>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200/70 text-xs text-slate-500">
                <th className="px-5 py-3.5 font-medium">{t('Name')}</th>
                <th className="px-5 py-3.5 font-medium">{t('Role')}</th>
                <th className="px-5 py-3.5 font-medium">{t('Status')}</th>
                <th className="px-5 py-3.5 text-right font-medium">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60">
              {loading ? (
                <tr>
                  <td colSpan={4} className="px-5 py-8 text-center text-slate-400">
                    {t('Loading…')}
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id} className="transition hover:bg-white/50">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-1.5 font-medium text-slate-900">
                        <span>{u.name}</span>
                        {u.id === currentUser?.id && (
                          <span className="text-xs font-normal text-slate-400">{t('(You)')}</span>
                        )}
                        {u.authSource === 'OIDC' && <Badge tone="cyan">SSO</Badge>}
                        {u.authSource === 'LDAP' && <Badge tone="amber">LDAP</Badge>}
                      </div>
                      <div className="font-mono text-xs text-slate-500">{u.email}</div>
                    </td>
                    <td className="px-5 py-3.5">
                      <Badge tone={u.roleColor ?? 'slate'}>
                        {localizeRoleName(u.role, u.roleName, t)}
                      </Badge>
                    </td>
                    <td className="px-5 py-3.5">
                      <Badge tone={u.isActive ? 'emerald' : 'rose'}>
                        {u.isActive ? t('Active') : t('Disabled')}
                      </Badge>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button size="xs" variant="ghost" onClick={() => openEdit(u)}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        {u.id !== currentUser?.id && (
                          <Button
                            size="xs"
                            variant="ghost"
                            className="hover:text-rose-600"
                            onClick={() => void handleDelete(u)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? editing.name : t('New user')}
      >
        <form onSubmit={handleSave} autoComplete="off" className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">{t('Name *')}</label>
            <Input
              required
              autoComplete="off"
              name="jitsideck_user_name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('Alex Taylor')}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              {t('Username *')}
            </label>
            <Input
              type="text"
              required
              disabled={Boolean(editing)}
              autoComplete="off"
              name="jitsideck_user_login"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="alex"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">{t('Role')}</label>
            <Select value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
              {roles.length > 0 ? (
                roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {localizeRoleName(r.id, r.name, t)}
                  </option>
                ))
              ) : (
                <>
                  <option value="ADMIN">{t('Administrator')}</option>
                  <option value="MODERATOR">{t('Moderator')}</option>
                  <option value="MEMBER">{t('Member')}</option>
                </>
              )}
            </Select>
          </div>

          {editing && editing.authSource !== 'LOCAL' ? (
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 px-3 py-2 text-xs text-slate-500">
              {t('Password is managed by an external provider')} (
              {editing.authSource === 'OIDC' ? 'SSO / OIDC' : 'LDAP'}).
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                {editing ? t('New password (optional)') : t('Password *')}
              </label>
              <PasswordInput
                preventAutofill
                required={!editing}
                minLength={6}
                autoComplete="new-password"
                name="jitsideck_user_pass"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  editing ? t('Leave blank to keep current password') : t('At least 6 characters')
                }
              />
            </div>
          )}

          {editing && editing.id !== currentUser?.id && (
            <div className="glass-subtle rounded-2xl p-3">
              <Switch checked={isActive} onChange={setIsActive} label={t('Account active')} />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={saving}>
              <Users className="h-4 w-4" />
              <span>{saving ? t('Saving…') : t('Save')}</span>
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
