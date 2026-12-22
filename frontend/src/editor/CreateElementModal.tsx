import { useState } from 'react';
import { ELEMENT_TYPES, LAYERS, elementTypeDef } from '../model/archimate';
import { folderOptions, nextElementName } from '../model/actions';
import type { ModelState } from '../model/state';

interface CreateElementModalProps {
  model: ModelState;
  initialFolderId?: string | null;
  onCancel: () => void;
  onCreate: (type: string, name: string, folderId?: string) => void;
}

const INITIAL_TYPE = 'businessActor';

export function CreateElementModal({
  model,
  initialFolderId,
  onCancel,
  onCreate,
}: CreateElementModalProps) {
  const [type, setType] = useState(INITIAL_TYPE);
  const [name, setName] = useState(() => nextElementName(model, INITIAL_TYPE));
  const [nameEdited, setNameEdited] = useState(false);
  const [folderId, setFolderId] = useState(
    initialFolderId && model.folders[initialFolderId] ? initialFolderId : '',
  );
  const [error, setError] = useState<string | null>(null);
  const folders = folderOptions(model);
  const def = elementTypeDef(type);

  const changeType = (nextType: string) => {
    setType(nextType);
    if (!nameEdited) setName(nextElementName(model, nextType));
  };

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal modal-narrow" onClick={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <h2>Новый элемент</h2>
          <button type="button" className="icon-btn" onClick={onCancel} title="Закрыть">
            ✕
          </button>
        </div>
        <form
          className="password-form"
          onSubmit={(event) => {
            event.preventDefault();
            const trimmedName = name.trim() || def.label;
            if (!type) {
              setError('Выберите тип элемента');
              return;
            }
            onCreate(type, trimmedName, folderId || undefined);
          }}
        >
          <label className="field">
            <span>Тип ArchiMate</span>
            <select
              className="select"
              value={type}
              onChange={(event) => changeType(event.target.value)}
              autoFocus
            >
              {LAYERS.map((layer) => {
                const types = ELEMENT_TYPES.filter((item) => item.layer === layer.id);
                if (types.length === 0) return null;
                return (
                  <optgroup key={layer.id} label={layer.label}>
                    {types.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </optgroup>
                );
              })}
            </select>
          </label>
          <label className="field">
            <span>Название</span>
            <input
              className="input"
              value={name}
              onChange={(event) => {
                setNameEdited(true);
                setName(event.target.value);
              }}
              placeholder="Название элемента"
              required
            />
          </label>
          <label className="field">
            <span>Папка</span>
            <select
              className="select"
              value={folderId}
              onChange={(event) => setFolderId(event.target.value)}
            >
              <option value="">Папка по типу элемента</option>
              {folders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.label}
                </option>
              ))}
            </select>
          </label>
          <p className="muted small">
            Элемент создаётся в модели. На текущую диаграмму его можно добавить кнопкой «→».
          </p>
          {error && <div className="error-text">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={onCancel}>
              Отмена
            </button>
            <button type="submit" className="btn btn-primary">
              Создать
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
