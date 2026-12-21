create table project_invites (
    token varchar(64) primary key,
    project_id uuid not null references projects(id) on delete cascade,
    role varchar(16) not null,
    created_by uuid references users(id) on delete set null,
    created_at timestamptz not null default now(),
    expires_at timestamptz,
    used_count int not null default 0
);

create index idx_project_invites_project on project_invites(project_id);
