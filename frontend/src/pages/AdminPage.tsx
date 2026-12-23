import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { AdminUserModal } from '../components/AdminUserModal';
import type { AdminUser } from '../types';

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUser | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await api<AdminUser[]>('/api/admin/users');
      setUsers(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить пользователей');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user?.isAdmin) void load();
    else setLoading(false);
  }, [user?.isAdmin, load]);

  if (!user?.isAdmin) {
    return (
      <div className="page">
        <main className="page-content">
          <div className="empty-state">
            <h3>Доступ запрещён</h3>
            <p>Раздел доступен только администраторам.</p>
            <button className="btn btn-primary" onClick={() => navigate('/projects')}>
              К проектам
            </button>
          </div>
        </main>
      </div>
    );
  }

  const remove = async (target: AdminUser) => {
    if (!window.confirm(`Удалить пользователя @${target.username}? Действие необратимо.`)) return;
    setError(null);
    try {
      await api<void>(`/api/admin/users/${target.id}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось удалить пользователя');
    }
  };

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">A</span>
          <span>WebArchi</span>
          <span className="admin-brand-badge">Администрирование</span>
        </div>
        <div className="topbar-right">
          <span className="user-chip" title={user.username}>
            {user.displayName || user.username}
          </span>
          <button className="btn btn-ghost" onClick={() => navigate('/projects')}>
            К проектам
          </button>
          <button
            className="btn btn-ghost"
            onClick={() => {
              logout();
              navigate('/login', { replace: true });
            }}
          >
            Выйти
          </button>
        </div>
      </header>
      <main className="page-content">
        <div className="page-heading">
          <div>
            <h1>Пользователи</h1>
            <p className="muted">
              Самостоятельная регистрация отключена: учётные записи создаются только здесь.
            </p>
          </div>
          <button
            className="btn btn-primary"
            onClick={() => {
              setEditingUser(null);
              setModalOpen(true);
            }}
          >
            + Пользователь
          </button>
        </div>
        {error && <div className="error-banner">{error}</div>}
        {loading ? (
          <div className="empty-state">Загрузка пользователей…</div>
        ) : users.length === 0 ? (
          <div className="empty-state">Пользователей пока нет</div>
        ) : (
          <div className="admin-users-list">
            {users.map((item) => {
              const self = item.id === user.id;
              return (
                <div key={item.id} className={`admin-user-row${item.disabled ? ' disabled' : ''}`}>
                  <div className="admin-user-main">
                    <div className="admin-user-title">
                      <strong>{item.displayName || item.username}</strong>
                      <span className="admin-user-username">@{item.username}</span>
                      {item.isAdmin && <span className="admin-badge admin-badge-admin">Администратор</span>}
                      {item.disabled && <span className="admin-badge admin-badge-disabled">Отключён</span>}
                      {self && <span className="admin-badge">Это вы</span>}
                    </div>
                    <div className="admin-user-meta">Создан: {formatDate(item.createdAt)}</div>
                  </div>
                  <div className="admin-user-actions">
                    <button
                      className="btn btn-sm btn-outline"
                      onClick={() => {
                        setEditingUser(item);
                        setModalOpen(true);
                      }}
                    >
                      Изменить
                    </button>
                    <button
                      className="btn btn-sm btn-danger-ghost"
                      disabled={self}
                      title={self ? 'Нельзя удалить собственную учётную запись' : 'Удалить пользователя'}
                      onClick={() => void remove(item)}
                    >
                      Удалить
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
      {modalOpen && (
        <AdminUserModal
          user={editingUser}
          selfId={user.id}
          onCancel={() => setModalOpen(false)}
          onSaved={() => {
            setModalOpen(false);
            void load();
          }}
        />
      )}
    </div>
  );
}
