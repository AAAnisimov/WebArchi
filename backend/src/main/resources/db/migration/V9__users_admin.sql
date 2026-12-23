-- User-level administration: admins create accounts; disabled accounts lose access.
alter table users add column if not exists is_admin boolean not null default false;
alter table users add column if not exists disabled boolean not null default false;

-- Promote the oldest existing account when upgrading an installation that has users
-- but no administrator yet (fresh installations use APP_ADMIN_USERNAME/PASSWORD).
update users
set is_admin = true
where id = (select id from users order by created_at, id limit 1)
  and not exists (select 1 from users where is_admin = true);
