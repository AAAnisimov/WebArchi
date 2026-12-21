create table audit_log (
    id bigserial primary key,
    project_id uuid references projects(id) on delete set null,
    user_id uuid references users(id) on delete set null,
    action varchar(64) not null,
    details jsonb,
    created_at timestamptz not null default now()
);

create index idx_audit_log_project on audit_log(project_id, created_at desc);
