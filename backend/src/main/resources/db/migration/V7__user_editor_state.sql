-- Per-user editor state: which view is open and the viewport for each view.
create table if not exists user_editor_state (
    user_id uuid not null references users(id) on delete cascade,
    project_id uuid not null references projects(id) on delete cascade,
    view_id uuid,
    viewports jsonb not null default '{}'::jsonb,
    updated_at timestamptz not null default now(),
    primary key (user_id, project_id)
);
