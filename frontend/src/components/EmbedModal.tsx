import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';

interface EmbedModalProps {
  projectId: string;
  currentViewId: string | null;
  onClose: () => void;
}

export function EmbedModal({ projectId, currentViewId, onClose }: EmbedModalProps) {
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api<{ token?: string }>(`/api/projects/${projectId}/embed`)
      .then((data) => {
        if (!cancelled) setToken(data.token ?? null);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Не удалось загрузить настройки встраивания');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const embedUrl = useMemo(() => {
    if (!token) return '';
    const origin = window.location.origin;
    const viewQuery = currentViewId ? `?view=${encodeURIComponent(currentViewId)}` : '';
    return `${origin}/embed/${token}${viewQuery}`;
  }, [token, currentViewId]);

  const iframeCode = useMemo(
    () =>
      embedUrl
        ? `<iframe src="${embedUrl}" width="100%" height="720" style="border:0" allowfullscreen></iframe>`
        : '',
    [embedUrl],
  );

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      window.setTimeout(() => setCopied(null), 1800);
    } catch {
      setError('Браузер не разрешил копирование — выделите текст вручную');
    }
  };

  const rotate = async () => {
    setBusy(true);
    setError(null);
    try {
      const data = await api<{ token: string }>(`/api/projects/${projectId}/embed`, { method: 'POST' });
      setToken(data.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать ссылку');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    if (!window.confirm('Отключить встраивание? Все ранее выданные ссылки перестанут работать.')) return;
    setBusy(true);
    setError(null);
    try {
      await api<void>(`/api/projects/${projectId}/embed`, { method: 'DELETE' });
      setToken(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отключить встраивание');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal embed-modal" onClick={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <h2>Встроить в Confluence</h2>
          <button type="button" className="icon-btn" onClick={onClose} title="Закрыть">
            ✕
          </button>
        </div>
        <p className="muted small">
          Ссылка открывает диаграмму и свойства объектов в режиме только просмотра. Доступ по ссылке
          не требует входа в WebArchi; любой, у кого есть ссылка, сможет увидеть проект и переключать
          его диаграммы.
        </p>
        {loading ? (
          <p className="muted">Загрузка…</p>
        ) : token ? (
          <>
            <label className="field">
              <span>Ссылка для просмотра</span>
              <div className="embed-copy-row">
                <input className="input" readOnly value={embedUrl} onFocus={(event) => event.currentTarget.select()} />
                <button type="button" className="btn btn-outline btn-sm" onClick={() => void copy(embedUrl, 'link')}>
                  {copied === 'link' ? 'Скопировано' : 'Копировать'}
                </button>
              </div>
            </label>
            <label className="field">
              <span>HTML-код для Confluence</span>
              <textarea
                className="textarea embed-code"
                readOnly
                rows={4}
                value={iframeCode}
                onFocus={(event) => event.currentTarget.select()}
              />
            </label>
            <div className="modal-actions embed-actions">
              <button
                type="button"
                className="btn btn-outline"
                disabled={busy}
                onClick={() => void copy(iframeCode, 'iframe')}
              >
                {copied === 'iframe' ? 'Код скопирован' : 'Копировать iframe'}
              </button>
              <button type="button" className="btn btn-outline" disabled={busy} onClick={() => void rotate()}>
                Пересоздать ссылку
              </button>
              <button type="button" className="btn btn-danger-ghost" disabled={busy} onClick={() => void revoke()}>
                Отключить
              </button>
            </div>
            <p className="muted small">
              Если ссылка попала не туда — нажмите «Пересоздать ссылку»; старые ссылки сразу перестанут
              работать. В iframe доступны масштаб, «Вписать», выбор объекта и просмотр его свойств.
            </p>
          </>
        ) : (
          <>
            <p className="muted">Встраивание для этого проекта ещё не включено.</p>
            <div className="modal-actions">
              <button type="button" className="btn btn-outline" onClick={onClose}>
                Отмена
              </button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void rotate()}>
                Создать ссылку для встраивания
              </button>
            </div>
          </>
        )}
        {error && <div className="error-text">{error}</div>}
      </div>
    </div>
  );
}
