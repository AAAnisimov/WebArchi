-- Full ID normalization: model identifiers become PostgreSQL uuid.
-- Archi IDs (id-<32 hex>) and WebArchi UUID strings are converted deterministically;
-- on export to .archimate they are serialized back as id-<32 hex>.

create function pg_temp.norm_uuid(raw text) returns uuid language plpgsql immutable as $$
declare
    s text;
    h text;
begin
    if raw is null or btrim(raw) = '' then
        return null;
    end if;
    s := lower(btrim(raw));
    if s ~ '^id-[0-9a-f]{32}$' then
        return (substr(s, 4, 8) || '-' || substr(s, 12, 4) || '-' || substr(s, 16, 4)
                || '-' || substr(s, 20, 4) || '-' || substr(s, 24, 12))::uuid;
    end if;
    begin
        return s::uuid;
    exception when others then
        h := md5('webarchi:' || raw);
        return (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-' || substr(h, 13, 4)
                || '-' || substr(h, 17, 4) || '-' || substr(h, 21, 12))::uuid;
    end;
end;
$$;

create function pg_temp.conv_map(m jsonb, fields text[]) returns jsonb language plpgsql immutable as $$
declare
    res jsonb := '{}'::jsonb;
    rec record;
    obj jsonb;
    f text;
    newid text;
begin
    if m is null or jsonb_typeof(m) <> 'object' then
        return '{}'::jsonb;
    end if;
    for rec in select key, value from jsonb_each(m) loop
        newid := pg_temp.norm_uuid(rec.key)::text;
        obj := rec.value;
        if obj is not null and jsonb_typeof(obj) = 'object' then
            foreach f in array fields loop
                if obj ? f and nullif(obj->>f, '') is not null then
                    obj := jsonb_set(obj, array[f], to_jsonb(pg_temp.norm_uuid(obj->>f)::text), true);
                end if;
            end loop;
        end if;
        res := res || jsonb_build_object(newid, obj);
    end loop;
    return res;
end;
$$;

create function pg_temp.conv_nodes(m jsonb) returns jsonb language sql immutable as $$
    select pg_temp.conv_map(m, array['id', 'elementId', 'parentId', 'referencedViewId']);
$$;

create function pg_temp.conv_edges(m jsonb) returns jsonb language sql immutable as $$
    select pg_temp.conv_map(m, array['id', 'relationshipId', 'sourceNodeId', 'targetNodeId']);
$$;

alter table project_relationships alter column source_id drop not null;
alter table project_relationships alter column target_id drop not null;
alter table project_relationships alter column source_id drop default;
alter table project_relationships alter column target_id drop default;

alter table project_folders drop constraint project_folders_pkey;
alter table project_elements drop constraint project_elements_pkey;
alter table project_relationships drop constraint project_relationships_pkey;
alter table project_views drop constraint project_views_pkey;

alter table project_folders
    alter column id type uuid using pg_temp.norm_uuid(id),
    alter column parent_id type uuid using pg_temp.norm_uuid(parent_id);

alter table project_elements
    alter column id type uuid using pg_temp.norm_uuid(id),
    alter column folder_id type uuid using pg_temp.norm_uuid(folder_id);

alter table project_relationships
    alter column id type uuid using pg_temp.norm_uuid(id),
    alter column folder_id type uuid using pg_temp.norm_uuid(folder_id),
    alter column source_id type uuid using pg_temp.norm_uuid(source_id),
    alter column target_id type uuid using pg_temp.norm_uuid(target_id);

alter table project_views
    alter column id type uuid using pg_temp.norm_uuid(id),
    alter column folder_id type uuid using pg_temp.norm_uuid(folder_id);

alter table project_folders add primary key (project_id, id);
alter table project_elements add primary key (project_id, id);
alter table project_relationships add primary key (project_id, id);
alter table project_views add primary key (project_id, id);

update project_model_meta
set meta = jsonb_set(meta, '{id}', to_jsonb(pg_temp.norm_uuid(meta->>'id')::text), true)
where meta ? 'id' and nullif(meta->>'id', '') is not null;

update project_views
set nodes = pg_temp.conv_nodes(nodes),
    edges = pg_temp.conv_edges(edges);

alter table projects drop column model;
