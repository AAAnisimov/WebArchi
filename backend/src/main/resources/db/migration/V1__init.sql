create table users (
    id uuid primary key,
    username varchar(64) not null unique,
    display_name varchar(128) not null,
    password_hash varchar(255) not null,
    created_at timestamptz not null default now()
);

create table projects (
    id uuid primary key,
    name varchar(255) not null,
    owner_id uuid not null references users(id) on delete cascade,
    model jsonb not null,
    seq bigint not null default 0,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table project_members (
    project_id uuid not null references projects(id) on delete cascade,
    user_id uuid not null references users(id) on delete cascade,
    role varchar(16) not null,
    primary key (project_id, user_id)
);

create index idx_project_members_user on project_members(user_id);

create table model_ops (
    project_id uuid not null references projects(id) on delete cascade,
    seq bigint not null,
    actor_id uuid,
    client_op_id varchar(64),
    payload jsonb not null,
    created_at timestamptz not null default now(),
    primary key (project_id, seq)
);
