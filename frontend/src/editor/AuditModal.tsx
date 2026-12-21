import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';

interface AuditEntry {
  id: number;
  projectId?: string;
  userId?: string;
  username?: string;
  action: string;
  details?: Record<string, unknown> | null;
  createdAt: string;
}

const ACTION_LABEL: Record<string, string> = {
  'project.created': 'Проект создан',
  'project.renamed': 'Проект переименован',
  'project.deleted': 'Проект удалён',
  'member.added': 'Участник добавлен',
  'member.role_changed': 'Роль участника изменена',
  'member.removed': 'Участник удалён',
  'invite.created': 'Создано приглашение',
  'invite.accepted': 'Приглашение принято',
  'invite.revoked': 'Приглашение отозвано',
  'model.imported': 'Модель импортирована',
  'auth.password_changed': 'Пароль изменён',
  'history.compacted': 'Журнал операций сжат',
};

const DETAIL_LABEL: Record<string, string> = {
  name: 'название',
  role: 'роль',
  previousRole: 'была роль',
  username: 'пользователь',
  model: 'модель',
  elements: 'элементов',
  relationships: 'связей',
  views: 'диаграмм',
  expiresAt: 'истекает',
  removed: 'удалено',
  remaining: 'осталось',
};

function formatDetails(entry: AuditEntry): string {
  if (!entry.details || typeof entry.details !== 'object') return '';
  return Object.entries(entry.details)
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([key, value]) => `${DETAIL_LABEL[key] ?? key}: ${String(value)}`)
    .join(' · ');
}

export function AuditModal({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api<AuditEntry[]>(`/api/projects/${projectId}/audit?limit=200`);
      setEntries(Array.isArray(list) ? list : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить журнал');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-audit" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Журнал действий</h2>
          <div className="audit-header-actions">
            <button className="btn btn-sm btn-outline" onClick={() => void load()} disabled={loading}>
              Обновить
            </button>
            <button className="icon-btn" onClick={onClose} title="Закрыть">
              ✕
            </button>
          </div>
        </div>
        {loading && <div className="hint-block">Загрузка…</div>}
        {error && <div className="error-text">{error}</div>}
        {!loading && !error && entries.length === 0 && (
          <p className="muted small">Записей пока нет.</p>
        )}
        {!loading && entries.length > 0 && (
          <div className="audit-list">
            {entries.map((entry) => (
              <div key={entry.id} className="audit-row">
                <div className="audit-time muted small">
                  {new Date(entry.createdAt).toLocaleString('ru-RU')}
                </div>
                <div className="audit-main">
                  <b>{ACTION_LABEL[entry.action] ?? entry.action}</b>
                  <div className="muted small">
                    {entry.username ? `@${entry.username}` : 'Система'}
                  </div>
                </div>
                <div className="audit-details muted small">{formatDetails(entry)}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
