import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';

export function LoginPage() {
  const { user, login, register } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;
  const nextParam = new URLSearchParams(location.search).get('next');
  const nextPath =
    nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//')
      ? nextParam
      : from || '/projects';
  const [registrationEnabled, setRegistrationEnabled] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api<{ registrationEnabled: boolean; setupRequired?: boolean }>('/api/auth/config')
      .then((config) => {
        if (!cancelled) {
          setRegistrationEnabled(Boolean(config.registrationEnabled));
          setSetupRequired(Boolean(config.setupRequired));
          if (!config.registrationEnabled) setMode('login');
        }
      })
      .catch(() => {
        if (!cancelled) setRegistrationEnabled(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (setupRequired) {
    return <Navigate to="/admin" replace />;
  }

  if (user) {
    return <Navigate to={nextPath} replace />;
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        await login(username, password);
      } else {
        await register(username, password, displayName);
      }
      navigate(nextPath, { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось выполнить вход');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-intro">
        <div className="brand brand-large">
          <span className="brand-mark">A</span>
          <span>WebArchi</span>
        </div>
        <h1>ArchiMate-моделирование прямо в браузере</h1>
        <p>
          Загрузите ArchiMate-модель, рисуйте диаграммы и редактируйте её вместе с командой в реальном времени.
          Изменения участников появляются мгновенно, без ручного слияния файлов.
        </p>
        <ul className="feature-list">
          <li>Диаграммы ArchiMate 3.1: элементы, связи, слои</li>
          <li>Одновременное редактирование и presence-курсоры</li>
          <li>Роли участников: владелец, редактор, наблюдатель</li>
          <li>Хранение в PostgreSQL, запуск в Docker</li>
        </ul>
      </div>

      <form className="auth-card" onSubmit={onSubmit}>
        <h2>{mode === 'login' ? 'Вход' : 'Регистрация'}</h2>
        <label className="field">
          <span>Логин</span>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            placeholder="например, ivanov"
            required
          />
        </label>
        {mode === 'register' && (
          <label className="field">
            <span>Отображаемое имя</span>
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Иван Иванов"
            />
          </label>
        )}
        <label className="field">
          <span>Пароль</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
          />
        </label>
        {error && <div className="error-text">{error}</div>}
        <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
          {busy ? 'Подождите…' : mode === 'login' ? 'Войти' : 'Создать аккаунт'}
        </button>
        {registrationEnabled ? (
          <div className="auth-switch">
            {mode === 'login' ? (
              <>
                Нет аккаунта?{' '}
                <button type="button" className="link-btn" onClick={() => setMode('register')}>
                  Зарегистрироваться
                </button>
              </>
            ) : (
              <>
                Уже есть аккаунт?{' '}
                <button type="button" className="link-btn" onClick={() => setMode('login')}>
                  Войти
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="auth-switch muted small">
            Самостоятельная регистрация отключена. Учётные записи создаёт администратор.
          </div>
        )}
      </form>
    </div>
  );
}
