import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';

interface AcceptedInvite {
  projectId: string;
  projectName: string;
  role: string;
}

export function InvitePage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [projectName, setProjectName] = useState<string | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    api<AcceptedInvite>(`/api/invites/${encodeURIComponent(token)}/accept`, { method: 'POST' })
      .then((result) => {
        setProjectName(result.projectName);
        navigate(`/project/${result.projectId}`, { replace: true });
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Не удалось принять приглашение'));
  }, [token, navigate]);

  return (
    <div className="fullscreen-center">
      <div className="invite-accept-card">
        {error ? (
          <>
            <h2>Приглашение недоступно</h2>
            <p className="error-text">{error}</p>
            <button className="btn btn-primary" onClick={() => navigate('/projects', { replace: true })}>
              К проектам
            </button>
          </>
        ) : (
          <>
            <h2>Принимаем приглашение…</h2>
            {projectName && <p className="muted">Проект: {projectName}</p>}
          </>
        )}
      </div>
    </div>
  );
}
