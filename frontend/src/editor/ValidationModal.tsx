import { useMemo } from 'react';
import { validateModel, type ValidationIssue } from '../model/modelValidation';
import type { ModelState } from '../model/state';

interface ValidationModalProps {
  model: ModelState;
  onClose: () => void;
  onNavigate: (issue: ValidationIssue) => void;
}

export function ValidationModal({ model, onClose, onNavigate }: ValidationModalProps) {
  const issues = useMemo(() => validateModel(model), [model]);
  const errors = issues.filter((issue) => issue.severity === 'error').length;
  const warnings = issues.length - errors;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal modal-audit" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Проверка модели</h2>
          <button className="icon-btn" onClick={onClose} title="Закрыть">
            ✕
          </button>
        </div>
        <div className="validation-summary">
          <span className="severity-badge severity-error">Ошибки: {errors}</span>
          <span className="severity-badge severity-warning">Предупреждения: {warnings}</span>
        </div>
        {issues.length === 0 ? (
          <p className="muted">Проблем не найдено.</p>
        ) : (
          <div className="validation-list">
            {issues.map((issue) => (
              <div key={issue.id} className={`validation-row validation-${issue.severity}`}>
                <span className={`severity-dot severity-${issue.severity}`} />
                <div className="validation-message">{issue.message}</div>
                {issue.viewId || issue.elementId || issue.relationshipId ? (
                  <button
                    className="btn btn-sm btn-outline"
                    onClick={() => onNavigate(issue)}
                  >
                    Открыть
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
