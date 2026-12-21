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
public class InviteRepository {

    public record InviteRow(String token, UUID projectId, String role, UUID createdBy,
                            Instant createdAt, Instant expiresAt, int usedCount) {
    }

    private static final RowMapper<InviteRow> MAPPER = (rs, i) -> {
        Timestamp expires = rs.getTimestamp("expires_at");
        return new InviteRow(
                rs.getString("token"),
                rs.getObject("project_id", UUID.class),
                rs.getString("role"),
                rs.getObject("created_by", UUID.class),
                rs.getTimestamp("created_at").toInstant(),
                expires == null ? null : expires.toInstant(),
                rs.getInt("used_count"));
    };

    private final JdbcTemplate jdbc;

    public InviteRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void insert(String token, UUID projectId, String role, UUID createdBy, Instant expiresAt) {
        jdbc.update("insert into project_invites(token, project_id, role, created_by, expires_at) values (?, ?, ?, ?, ?)",
                token, projectId, role, createdBy, expiresAt == null ? null : Timestamp.from(expiresAt));
    }

    public Optional<InviteRow> findByToken(String token) {
        return jdbc.query("select * from project_invites where token = ?", MAPPER, token).stream().findFirst();
    }

    public List<InviteRow> listByProject(UUID projectId) {
        return jdbc.query("select * from project_invites where project_id = ? order by created_at desc", MAPPER, projectId);
    }

    public int deleteByToken(UUID projectId, String token) {
        return jdbc.update("delete from project_invites where project_id = ? and token = ?", projectId, token);
    }

    public int deleteAny(String token) {
        return jdbc.update("delete from project_invites where token = ?", token);
    }

    public void incrementUsed(String token) {
        jdbc.update("update project_invites set used_count = used_count + 1 where token = ?", token);
    }
}
