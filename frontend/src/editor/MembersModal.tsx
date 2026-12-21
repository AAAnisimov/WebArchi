import { useEffect, useState } from 'react';
import { api } from '../api';
import type { Member, Role } from '../types';

interface UserSearchResult {
  id: string;
  username: string;
  displayName: string;
}

interface InviteInfo {
  token: string;
  projectId: string;
  role: 'EDITOR' | 'VIEWER';
  createdAt: string;
  expiresAt: string | null;
  usedCount: number;
}

interface MembersModalProps {
  projectId: string;
  members: Member[];
  isOwner: boolean;
  currentUserId?: string;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}

const ROLE_LABEL: Record<Role, string> = {
  OWNER: 'Владелец',
  EDITOR: 'Редактор',
  VIEWER: 'Наблюдатель',
};

export function MembersModal({
  projectId,
  members,
  isOwner,
  currentUserId,
  onClose,
  onChanged,
}: MembersModalProps) {
  const [username, setUsername] = useState('');
  const [role, setRole] = useState<'EDITOR' | 'VIEWER'>('EDITOR');
  const [suggestions, setSuggestions] = useState<UserSearchResult[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inviteRole, setInviteRole] = useState<'EDITOR' | 'VIEWER'>('EDITOR');
  const [inviteDays, setInviteDays] = useState<'7' | '30' | '90' | 'never'>('7');
  const [invites, setInvites] = useState<InviteInfo[]>([]);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [invitesBusy, setInvitesBusy] = useState(false);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  const loadInvites = async () => {
    try {
      const list = await api<InviteInfo[]>(`/api/projects/${projectId}/invites`);
      setInvites(list);
    } catch {
      setInvites([]);
    }
  };

  useEffect(() => {
    if (!isOwner) return;
    let cancelled = false;
    api<InviteInfo[]>(`/api/projects/${projectId}/invites`)
      .then((list) => {
        if (!cancelled) setInvites(list);
      })
      .catch(() => {
        if (!cancelled) setInvites([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOwner, projectId]);

  const inviteUrl = (token: string) => `${window.location.origin}/invite/${token}`;

  const copyInvite = async (token: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Clipboard may be unavailable in an insecure context; the link stays visible for manual copying.
    }
    setCopiedToken(token);
    window.setTimeout(() => setCopiedToken((current) => (current === token ? null : current)), 2000);
  };

  const createInvite = async () => {
    setInvitesBusy(true);
    setInviteError(null);
    try {
      const created = await api<{ token: string }>(`/api/projects/${projectId}/invites`, {
        method: 'POST',
        body: JSON.stringify({
          role: inviteRole,
          expiresInDays: inviteDays === 'never' ? null : Number(inviteDays),
        }),
      });
      setInviteLink(inviteUrl(created.token));
      setCopiedToken(null);
      await loadInvites();
    } catch (e) {
      setInviteError(e instanceof Error ? e.message : 'Не удалось создать приглашение');
    } finally {
      setInvitesBusy(false);
    }
  };

  const revokeInvite = async (token: string) => {
    setInvitesBusy(true);
    setInviteError(null);
    try {
      await api(`/api/projects/${projectId}/invites/${token}`, { method: 'DELETE' });
      if (inviteLink === inviteUrl(token)) setInviteLink(null);
      await loadInvites();
    } catch (e) {
      setInviteError(e instanceof Error ? e.message : 'Не удалось отозвать приглашение');
    } finally {
      setInvitesBusy(false);
    }
  };

  useEffect(() => {
    const q = username.trim();
    if (q.length < 1) {
      setSuggestions([]);
      return;
    }
    const timer = window.setTimeout(() => {
      api<UserSearchResult[]>(`/api/users/search?q=${encodeURIComponent(q)}`)
        .then((list) => setSuggestions(list))
        .catch(() => setSuggestions([]));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [username]);

  const addMember = async () => {
    const uname = username.trim();
    if (!uname) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/projects/${projectId}/members`, {
        method: 'POST',
        body: JSON.stringify({ username: uname, role }),
      });
      setUsername('');
      setSuggestions([]);
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось добавить участника');
    } finally {
      setBusy(false);
    }
  };

  const changeRole = async (member: Member, nextRole: 'EDITOR' | 'VIEWER') => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/projects/${projectId}/members`, {
        method: 'POST',
        body: JSON.stringify({ username: member.username, role: nextRole }),
      });
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось изменить роль');
    } finally {
      setBusy(false);
    }
  };

  const removeMember = async (member: Member) => {
    if (!window.confirm(`Удалить участника ${member.displayName} (@${member.username}) из проекта?`)) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(`/api/projects/${projectId}/members/${member.userId}`, { method: 'DELETE' });
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось удалить участника');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Участники проекта</h2>
          <button className="icon-btn" onClick={onClose} title="Закрыть">
            ✕
          </button>
        </div>

        <div className="members-list">
          {members.map((member) => {
            const isSelf = member.userId === currentUserId;
            return (
              <div key={member.userId} className="member-row">
                <div className="member-info">
                  <div className="member-name">
                    {member.displayName} {isSelf ? <span className="muted small">(вы)</span> : null}
                  </div>
                  <div className="muted small">@{member.username}</div>
                </div>
                {isOwner && member.role !== 'OWNER' ? (
                  <div className="member-controls">
                    <select
                      className="select select-sm"
                      value={member.role}
                      disabled={busy}
                      onChange={(e) => void changeRole(member, e.target.value as 'EDITOR' | 'VIEWER')}
                    >
                      <option value="EDITOR">Редактор</option>
                      <option value="VIEWER">Наблюдатель</option>
                    </select>
                    <button
                      className="btn btn-sm btn-danger-ghost"
                      disabled={busy}
                      onClick={() => void removeMember(member)}
                    >
                      Удалить
                    </button>
                  </div>
                ) : (
                  <span className={`role-badge role-${member.role.toLowerCase()}`}>
                    {ROLE_LABEL[member.role]}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {isOwner ? (
          <div className="add-member">
            <h3>Добавить участника</h3>
            <div className="add-member-row">
              <div className="suggest-wrap">
                <input
                  className="input"
                  placeholder="Логин пользователя"
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    setShowSuggestions(true);
                  }}
                  onFocus={() => setShowSuggestions(true)}
                  onBlur={() => {
                    window.setTimeout(() => setShowSuggestions(false), 150);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void addMember();
                    }
                  }}
                />
                {showSuggestions && suggestions.length > 0 && (
                  <div className="suggest-list">
                    {suggestions.map((suggestion) => (
                      <button
                        key={suggestion.id}
                        type="button"
                        className="suggest-item"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setUsername(suggestion.username);
                          setShowSuggestions(false);
                          setSuggestions([]);
                        }}
                      >
                        <b>{suggestion.username}</b> <span className="muted">{suggestion.displayName}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <select
                className="select"
                value={role}
                onChange={(e) => setRole(e.target.value as 'EDITOR' | 'VIEWER')}
              >
                <option value="EDITOR">Редактор</option>
                <option value="VIEWER">Наблюдатель</option>
              </select>
              <button className="btn btn-primary" disabled={busy || !username.trim()} onClick={() => void addMember()}>
                Добавить
              </button>
            </div>
            <p className="muted small">
              Новый участник должен быть предварительно зарегистрирован в системе. Изменение роли или
              удаление отключит его текущую сессию.
            </p>
          </div>
        ) : (
          <p className="muted small">Приглашать и удалять участников может только владелец проекта.</p>
        )}

        {isOwner && (
          <div className="add-member invite-block">
            <h3>Приглашение по ссылке</h3>
            <div className="add-member-row">
              <select
                className="select"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as 'EDITOR' | 'VIEWER')}
              >
                <option value="EDITOR">Редактор</option>
                <option value="VIEWER">Наблюдатель</option>
              </select>
              <select
                className="select"
                value={inviteDays}
                onChange={(e) => setInviteDays(e.target.value as '7' | '30' | '90' | 'never')}
              >
                <option value="7">7 дней</option>
                <option value="30">30 дней</option>
                <option value="90">90 дней</option>
                <option value="never">Бессрочно</option>
              </select>
              <button
                className="btn btn-primary"
                disabled={invitesBusy}
                onClick={() => void createInvite()}
              >
                Создать ссылку
              </button>
            </div>
            {inviteLink && (
              <div className="invite-link-row">
                <input
                  className="input invite-link-input"
                  readOnly
                  value={inviteLink}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button
                  className="btn btn-outline"
                  onClick={() => {
                    const token = inviteLink.split('/invite/')[1] ?? '';
                    void copyInvite(token, inviteLink);
                  }}
                >
                  {copiedToken === (inviteLink.split('/invite/')[1] ?? '') ? 'Скопировано' : 'Скопировать'}
                </button>
              </div>
            )}
            {inviteError && <div className="error-text">{inviteError}</div>}
            {invites.length > 0 && (
              <div className="invite-list">
                {invites.map((invite) => (
                  <div key={invite.token} className="invite-row">
                    <div>
                      <div className="invite-role">
                        {ROLE_LABEL[invite.role]} · использовано {invite.usedCount}
                      </div>
                      <div className="muted small">
                        {invite.expiresAt
                          ? `до ${new Date(invite.expiresAt).toLocaleString('ru-RU')}`
                          : 'бессрочно'}
                      </div>
                    </div>
                    <div className="member-controls">
                      <button
                        className="btn btn-sm btn-outline"
                        onClick={() => void copyInvite(invite.token, inviteUrl(invite.token))}
                      >
                        {copiedToken === invite.token ? 'Скопировано' : 'Копировать'}
                      </button>
                      <button
                        className="btn btn-sm btn-danger-ghost"
                        disabled={invitesBusy}
                        onClick={() => void revokeInvite(invite.token)}
                      >
                        Отозвать
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <p className="muted small">
              Ссылка работает для зарегистрированных и новых пользователей: после входа они станут
              участниками проекта с выбранной ролью. Ссылку можно отозвать в любой момент.
            </p>
          </div>
        )}

        {error && <div className="error-text">{error}</div>}
      </div>
    </div>
  );
}
