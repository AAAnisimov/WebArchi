import { useState, type FormEvent } from 'react';
import { api } from '../api';
import type { AdminUser } from '../types';

interface AdminUserModalProps {
  user: AdminUser | null;
  selfId: string | undefined;
  onCancel: () => void;
  onSaved: () => void;
}

export function AdminUserModal({ user, selfId, onCancel, onSaved }: AdminUserModalProps) {
  const editing = Boolean(user);
  const isSelf = Boolean(user && selfId && user.id === selfId);
  const [username, setUsername] = useState(user?.username ?? '');
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [password, setPassword] = useState('');
  const [isAdmin, setIsAdmin] = useState(user?.isAdmin ?? false);
  const [disabled, setDisabled] = useState(user?.disabled ?? false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (editing && user) {
        const body: Record<string, unknown> = {
          displayName: displayName.trim(),
          isAdmin,
          disabled,
        };
        if (password) body.newPassword = password;
        await api<AdminUser>(`/api/admin/users/${user.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
      } else {
        await api<AdminUser>('/api/admin/users', {
          method: 'POST',
          body: JSON.stringify({
            username: username.trim(),
            password,
            displayName: displayName.trim(),
            isAdmin,
          }),
        });
      }
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить пользователя');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal modal-narrow" onClick={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <h2>{editing ? `Пользователь @${user?.username}` : 'Новый пользователь'}</h2>
          <button type="button" className="icon-btn" onClick={onCancel} title="Закрыть">
            ✕
          </button>
        </div>
        <form className="password-form" onSubmit={submit}>
          {!editing && (
            <label className="field">
              <span>Логин</span>
              <input
                className="input"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoComplete="off"
                placeholder="ivanov"
                required
              />
            </label>
          )}
          <label className="field">
            <span>Отображаемое имя</span>
            <input
              className="input"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="Иван Иванов"
            />
          </label>
          <label className="field">
            <span>{editing ? 'Новый пароль (необязательно)' : 'Пароль'}</span>
            <input
              className="input"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="new-password"
              minLength={8}
              placeholder={editing ? 'Оставьте пустым, чтобы не менять' : 'Не короче 8 символов'}
              required={!editing}
            />
          </label>
          <div className="checkbox-row">
            <label className="checkbox-label" title={isSelf ? 'Нельзя понизить собственную учётную запись' : undefined}>
              <input
                type="checkbox"
                checked={isAdmin}
                disabled={isSelf}
                onChange={(event) => setIsAdmin(event.target.checked)}
              />
              Администратор
            </label>
            <label className="checkbox-label" title={isSelf ? 'Нельзя отключить собственную учётную запись' : undefined}>
              <input
                type="checkbox"
                checked={disabled}
                disabled={isSelf}
                onChange={(event) => setDisabled(event.target.checked)}
              />
              Отключён
            </label>
          </div>
          <p className="muted small">
            Пароль — не короче 8 символов. При сбросе пароля или отключении учётной записи активные
            сессии пользователя будут завершены.
          </p>
          {error && <div className="error-text">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={onCancel}>
              Отмена
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Сохранение…' : editing ? 'Сохранить' : 'Создать пользователя'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
