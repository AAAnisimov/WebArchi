package com.webarchi.repo;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public class ProjectRepository {

    public record ProjectRow(UUID id, String name, UUID ownerId, long seq,
                             Instant createdAt, Instant updatedAt) {
    }

    public record ProjectSummary(UUID id, String name, UUID ownerId, String role, Instant updatedAt,
                                 int memberCount) {
    }

    public record MemberRow(UUID userId, String username, String displayName, String role) {
    }

    private static final RowMapper<ProjectRow> PROJECT_MAPPER = (rs, i) -> new ProjectRow(
            rs.getObject("id", UUID.class),
            rs.getString("name"),
            rs.getObject("owner_id", UUID.class),
            rs.getLong("seq"),
            rs.getTimestamp("created_at").toInstant(),
            rs.getTimestamp("updated_at").toInstant());

    private static final RowMapper<ProjectSummary> SUMMARY_MAPPER = (rs, i) -> new ProjectSummary(
            rs.getObject("id", UUID.class),
            rs.getString("name"),
            rs.getObject("owner_id", UUID.class),
            rs.getString("role"),
            rs.getTimestamp("updated_at").toInstant(),
            rs.getInt("member_count"));

    private static final RowMapper<MemberRow> MEMBER_MAPPER = (rs, i) -> new MemberRow(
            rs.getObject("user_id", UUID.class),
            rs.getString("username"),
            rs.getString("display_name"),
            rs.getString("role"));

    private final JdbcTemplate jdbc;

    public ProjectRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void insert(UUID id, String name, UUID ownerId) {
        jdbc.update("insert into projects(id, name, owner_id, seq, created_at, updated_at) values (?, ?, ?, 0, now(), now())",
                id, name, ownerId);
    }

    public Optional<ProjectRow> findById(UUID id) {
        return jdbc.query("select id, name, owner_id, seq, created_at, updated_at from projects where id = ?",
                PROJECT_MAPPER, id).stream().findFirst();
    }

    public Optional<Long> findSeq(UUID id) {
        return jdbc.query("select seq from projects where id = ?",
                (rs, i) -> rs.getLong(1), id).stream().findFirst();
    }

    public List<ProjectSummary> listForUser(UUID userId) {
        return jdbc.query("""
                select p.id, p.name, p.owner_id, pm.role, p.updated_at,
                       (select count(*) from project_members m2 where m2.project_id = p.id) as member_count
                from projects p
                join project_members pm on pm.project_id = p.id
                where pm.user_id = ?
                order by p.updated_at desc
                """, SUMMARY_MAPPER, userId);
    }

    public Optional<String> findRole(UUID projectId, UUID userId) {
        return jdbc.query("select role from project_members where project_id = ? and user_id = ?",
                (rs, i) -> rs.getString("role"), projectId, userId).stream().findFirst();
    }

    public List<MemberRow> listMembers(UUID projectId) {
        return jdbc.query("""
                select pm.user_id, u.username, u.display_name, pm.role
                from project_members pm
                join users u on u.id = pm.user_id
                where pm.project_id = ?
                order by case pm.role when 'OWNER' then 0 when 'EDITOR' then 1 else 2 end, u.username
                """, MEMBER_MAPPER, projectId);
    }

    public void addMember(UUID projectId, UUID userId, String role) {
        jdbc.update("""
                insert into project_members(project_id, user_id, role) values (?, ?, ?)
                on conflict (project_id, user_id) do update set role = excluded.role
                """, projectId, userId, role);
    }

    public int removeMember(UUID projectId, UUID userId) {
        return jdbc.update("delete from project_members where project_id = ? and user_id = ?", projectId, userId);
    }

    public void updateSeq(UUID projectId, long seq) {
        jdbc.update("update projects set seq = ?, updated_at = now() where id = ?", seq, projectId);
    }

    public void updateName(UUID projectId, String name) {
        jdbc.update("update projects set name = ?, updated_at = now() where id = ?", name, projectId);
    }

    public void delete(UUID projectId) {
        jdbc.update("delete from projects where id = ?", projectId);
    }

    public void touch(UUID projectId) {
        jdbc.update("update projects set updated_at = now() where id = ?", projectId);
    }

    public Instant updatedAt(UUID projectId) {
        Timestamp ts = jdbc.queryForObject("select updated_at from projects where id = ?", Timestamp.class, projectId);
        return ts == null ? null : ts.toInstant();
    }
}
