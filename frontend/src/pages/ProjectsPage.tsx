import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { ChangePasswordModal } from '../components/ChangePasswordModal';
import type { ProjectSummary, Role } from '../types';

const ROLE_LABEL: Record<Role, string> = {
  OWNER: 'Владелец',
  EDITOR: 'Редактор',
  VIEWER: 'Наблюдатель',
};

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('ru-RU', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function ProjectsPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const load = useCallback(async () => {
    try {
      const list = await api<ProjectSummary[]>('/api/projects');
      setProjects(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить проекты');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const onCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const created = await api<ProjectSummary>('/api/projects', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim() }),
      });
      setProjects((prev) => [created, ...prev]);
      setName('');
      navigate(`/project/${created.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось создать проект');
    } finally {
      setCreating(false);
    }
  };

  const onRename = async (project: ProjectSummary) => {
    const next = window.prompt('Новое название проекта', project.name);
    if (!next || !next.trim() || next.trim() === project.name) return;
    try {
      await api(`/api/projects/${project.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: next.trim() }),
      });
      setProjects((prev) => prev.map((p) => (p.id === project.id ? { ...p, name: next.trim() } : p)));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось переименовать проект');
    }
  };

  const onDelete = async (project: ProjectSummary) => {
    if (!window.confirm(`Удалить проект «${project.name}» со всеми диаграммами? Действие необратимо.`)) return;
    try {
      await api(`/api/projects/${project.id}`, { method: 'DELETE' });
      setProjects((prev) => prev.filter((p) => p.id !== project.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось удалить проект');
    }
  };

  const onLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">A</span>
          <span>WebArchi</span>
        </div>
        <div className="topbar-right">
          <span className="user-chip" title={user?.username}>
            {user?.displayName || user?.username}
          </span>
          {user?.isAdmin && (
            <button className="btn btn-ghost" onClick={() => navigate('/admin')}>
              Администрирование
            </button>
          )}
          <button className="btn btn-ghost" onClick={() => setShowPassword(true)}>
            Пароль
          </button>
          <button className="btn btn-ghost" onClick={onLogout}>
            Выйти
          </button>
        </div>
      </header>

      <main className="page-content">
        <div className="page-heading">
          <div>
            <h1>Проекты</h1>
            <p className="muted">Модели ArchiMate, доступные вам и вашей команде</p>
          </div>
          <form className="create-form" onSubmit={onCreate}>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Название нового проекта"
              maxLength={200}
            />
            <button className="btn btn-primary" type="submit" disabled={creating || !name.trim()}>
              {creating ? 'Создание…' : '+ Создать проект'}
            </button>
          </form>
        </div>

        {error && <div className="error-banner">{error}</div>}

        {loading ? (
          <div className="empty-state">Загрузка проектов…</div>
        ) : projects.length === 0 ? (
          <div className="empty-state">
            <h3>Проектов пока нет</h3>
            <p>Создайте первую модель ArchiMate, чтобы начать работу.</p>
          </div>
        ) : (
          <div className="projects-grid">
            {projects.map((project) => (
              <div
                key={project.id}
                className="project-card"
                onClick={() => navigate(`/project/${project.id}`)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') navigate(`/project/${project.id}`);
                }}
              >
                <div className="project-card-head">
                  <h3>{project.name}</h3>
                  <span className={`role-badge role-${project.role.toLowerCase()}`}>
                    {ROLE_LABEL[project.role]}
                  </span>
                </div>
                <div className="project-card-meta">
                  <span>Участников: {project.memberCount}</span>
                  <span>Изменён: {formatDate(project.updatedAt)}</span>
                </div>
                <div className="project-card-actions">
                  {(project.role === 'OWNER' || project.role === 'EDITOR') && (
                    <button
                      className="btn btn-sm btn-ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        void onRename(project);
                      }}
                    >
                      Переименовать
                    </button>
                  )}
                  {project.role === 'OWNER' && (
                    <button
                      className="btn btn-sm btn-danger-ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        void onDelete(project);
                      }}
                    >
                      Удалить
                    </button>
                  )}
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate(`/project/${project.id}`);
                    }}
                  >
                    Открыть
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
      {showPassword && <ChangePasswordModal onClose={() => setShowPassword(false)} />}
    </div>
  );
}
