-- Partial normalization: the canonical model is stored in project_* tables.
-- Diagram layout (nodes/edges) remains JSONB per view; model_ops/audit details stay JSONB.

create table project_model_meta (
    project_id uuid primary key references projects(id) on delete cascade,
    meta jsonb not null default '{}'::jsonb
);

create table project_folders (
    project_id uuid not null references projects(id) on delete cascade,
    id varchar(200) not null,
    name text not null default '',
    parent_id varchar(200),
    type varchar(64),
    extra jsonb not null default '{}'::jsonb,
    primary key (project_id, id)
);

create table project_elements (
    project_id uuid not null references projects(id) on delete cascade,
    id varchar(200) not null,
    type varchar(128) not null,
    name text not null default '',
    folder_id varchar(200),
    documentation text,
    properties jsonb not null default '[]'::jsonb,
    archi_attrs jsonb not null default '{}'::jsonb,
    extra jsonb not null default '{}'::jsonb,
    primary key (project_id, id)
);

create table project_relationships (
    project_id uuid not null references projects(id) on delete cascade,
    id varchar(200) not null,
    type varchar(128) not null,
    name text not null default '',
    folder_id varchar(200),
    documentation text,
    source_id varchar(200) not null default '',
    target_id varchar(200) not null default '',
    properties jsonb not null default '[]'::jsonb,
    archi_attrs jsonb not null default '{}'::jsonb,
    extra jsonb not null default '{}'::jsonb,
    primary key (project_id, id)
);

create table project_views (
    project_id uuid not null references projects(id) on delete cascade,
    id varchar(200) not null,
    name text not null default '',
    kind varchar(32),
    folder_id varchar(200),
    documentation text,
    viewpoint varchar(255),
    properties jsonb not null default '[]'::jsonb,
    nodes jsonb not null default '{}'::jsonb,
    edges jsonb not null default '{}'::jsonb,
    archi_attrs jsonb not null default '{}'::jsonb,
    extra jsonb not null default '{}'::jsonb,
    primary key (project_id, id)
);

create table project_images (
    project_id uuid not null references projects(id) on delete cascade,
    path varchar(255) not null,
    mime varchar(64) not null,
    name text,
    data bytea not null,
    primary key (project_id, path)
);

create index idx_project_folders_parent on project_folders(project_id, parent_id);
create index idx_project_elements_folder on project_elements(project_id, folder_id);
create index idx_project_relationships_source on project_relationships(project_id, source_id);
create index idx_project_relationships_target on project_relationships(project_id, target_id);
create index idx_project_views_folder on project_views(project_id, folder_id);

comment on column projects.model is 'Legacy JSON snapshot (read-only after V5); canonical model is stored in project_* tables';

-- Backfill from the legacy projects.model jsonb snapshot (no-op on fresh databases).
insert into project_model_meta(project_id, meta)
select p.id,
       coalesce(p.model->'meta',
                jsonb_build_object('name', p.name, 'version', '1.0', 'documentation', ''))
from projects p
where p.model is not null
on conflict (project_id) do nothing;

insert into project_folders(project_id, id, name, parent_id, type, extra)
select p.id,
       coalesce(f.value->>'id', f.key),
       coalesce(f.value->>'name', ''),
       nullif(f.value->>'parentId', ''),
       nullif(f.value->>'type', ''),
       f.value - 'id' - 'name' - 'parentId' - 'type'
from projects p
cross join lateral jsonb_each(
    case when jsonb_typeof(p.model->'folders') = 'object' then p.model->'folders' else '{}'::jsonb end
) f
where p.model is not null
on conflict (project_id, id) do nothing;

insert into project_elements(project_id, id, type, name, folder_id, documentation, properties, archi_attrs, extra)
select p.id,
       coalesce(e.value->>'id', e.key),
       coalesce(nullif(e.value->>'type', ''), 'businessActor'),
       coalesce(e.value->>'name', ''),
       nullif(e.value->>'folderId', ''),
       e.value->>'documentation',
       case when jsonb_typeof(e.value->'properties') = 'array' then e.value->'properties' else '[]'::jsonb end,
       case when jsonb_typeof(e.value->'archiAttrs') = 'object' then e.value->'archiAttrs' else '{}'::jsonb end,
       e.value - 'id' - 'type' - 'name' - 'folderId' - 'documentation' - 'properties' - 'archiAttrs'
from projects p
cross join lateral jsonb_each(
    case when jsonb_typeof(p.model->'elements') = 'object' then p.model->'elements' else '{}'::jsonb end
) e
where p.model is not null
on conflict (project_id, id) do nothing;

insert into project_relationships(project_id, id, type, name, folder_id, documentation,
                                  source_id, target_id, properties, archi_attrs, extra)
select p.id,
       coalesce(r.value->>'id', r.key),
       coalesce(nullif(r.value->>'type', ''), 'association'),
       coalesce(r.value->>'name', ''),
       nullif(r.value->>'folderId', ''),
       r.value->>'documentation',
       coalesce(r.value->>'sourceId', ''),
       coalesce(r.value->>'targetId', ''),
       case when jsonb_typeof(r.value->'properties') = 'array' then r.value->'properties' else '[]'::jsonb end,
       case when jsonb_typeof(r.value->'archiAttrs') = 'object' then r.value->'archiAttrs' else '{}'::jsonb end,
       r.value - 'id' - 'type' - 'name' - 'folderId' - 'documentation' - 'sourceId' - 'targetId'
                     - 'properties' - 'archiAttrs'
from projects p
cross join lateral jsonb_each(
    case when jsonb_typeof(p.model->'relationships') = 'object' then p.model->'relationships' else '{}'::jsonb end
) r
where p.model is not null
on conflict (project_id, id) do nothing;

insert into project_views(project_id, id, name, kind, folder_id, documentation, viewpoint,
                          properties, nodes, edges, archi_attrs, extra)
select p.id,
       coalesce(v.value->>'id', v.key),
       coalesce(v.value->>'name', ''),
       nullif(v.value->>'kind', ''),
       nullif(v.value->>'folderId', ''),
       v.value->>'documentation',
       nullif(v.value->>'viewpoint', ''),
       case when jsonb_typeof(v.value->'properties') = 'array' then v.value->'properties' else '[]'::jsonb end,
       case when jsonb_typeof(v.value->'nodes') = 'object' then v.value->'nodes' else '{}'::jsonb end,
       case when jsonb_typeof(v.value->'edges') = 'object' then v.value->'edges' else '{}'::jsonb end,
       case when jsonb_typeof(v.value->'archiAttrs') = 'object' then v.value->'archiAttrs' else '{}'::jsonb end,
       v.value - 'id' - 'name' - 'kind' - 'folderId' - 'documentation' - 'viewpoint'
                     - 'properties' - 'nodes' - 'edges' - 'archiAttrs'
from projects p
cross join lateral jsonb_each(
    case when jsonb_typeof(p.model->'views') = 'object' then p.model->'views' else '{}'::jsonb end
) v
where p.model is not null
on conflict (project_id, id) do nothing;

insert into project_images(project_id, path, mime, name, data)
select p.id,
       img.key,
       substring(img.value->>'dataUrl' from '^data:(image/[^;]+);base64,'),
       img.value->>'name',
       decode(split_part(img.value->>'dataUrl', ',', 2), 'base64')
from projects p
cross join lateral jsonb_each(
    case when jsonb_typeof(p.model->'images') = 'object' then p.model->'images' else '{}'::jsonb end
) img
where p.model is not null
  and (img.value->>'dataUrl') ~ '^data:image/[A-Za-z0-9.+-]+;base64,'
on conflict (project_id, path) do nothing;

alter table projects alter column model drop not null;
