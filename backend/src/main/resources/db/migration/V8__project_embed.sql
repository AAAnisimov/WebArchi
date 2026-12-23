-- Read-only public embed tokens for sharing a project snapshot (e.g. via Confluence iframe).
create table if not exists project_embed_tokens (
    project_id uuid primary key references projects(id) on delete cascade,
    token text not null unique,
    created_by uuid references users(id) on delete set null,
    created_at timestamptz not null default now()
);
