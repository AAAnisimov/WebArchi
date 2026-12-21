package com.webarchi.repo;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

@Repository
public class AuditRepository {

    public record AuditRow(long id, UUID projectId, UUID userId, String username, String action,
                           String detailsJson, Instant createdAt) {
    }

    private static final RowMapper<AuditRow> MAPPER = (rs, i) -> new AuditRow(
            rs.getLong("id"),
            rs.getObject("project_id", UUID.class),
            rs.getObject("user_id", UUID.class),
            rs.getString("username"),
            rs.getString("action"),
            rs.getString("details_json"),
            rs.getTimestamp("created_at").toInstant());

    private final JdbcTemplate jdbc;

    public AuditRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void insert(UUID projectId, UUID userId, String action, String detailsJson) {
        jdbc.update("insert into audit_log(project_id, user_id, action, details) values (?, ?, ?, cast(? as jsonb))",
                projectId, userId, action, detailsJson);
    }

    public List<AuditRow> listByProject(UUID projectId, int limit) {
        return jdbc.query("""
                select a.id, a.project_id, a.user_id, u.username, a.action, a.details::text as details_json, a.created_at
                from audit_log a
                left join users u on u.id = a.user_id
                where a.project_id = ?
                order by a.created_at desc, a.id desc
                limit ?
                """, MAPPER, projectId, limit);
    }
}
