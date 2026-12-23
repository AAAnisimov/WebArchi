package com.webarchi.repo;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.Optional;
import java.util.UUID;

@Repository
public class EmbedRepository {

    public record EmbedTokenRow(UUID projectId, String token) {
    }

    private final JdbcTemplate jdbc;

    public EmbedRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<EmbedTokenRow> findByProject(UUID projectId) {
        return jdbc.query(
                        "select project_id, token from project_embed_tokens where project_id = ?",
                        (rs, i) -> new EmbedTokenRow(rs.getObject("project_id", UUID.class), rs.getString("token")),
                        projectId)
                .stream()
                .findFirst();
    }

    public Optional<EmbedTokenRow> findByToken(String token) {
        return jdbc.query(
                        "select project_id, token from project_embed_tokens where token = ?",
                        (rs, i) -> new EmbedTokenRow(rs.getObject("project_id", UUID.class), rs.getString("token")),
                        token)
                .stream()
                .findFirst();
    }

    public void upsert(UUID projectId, String token, UUID actorId) {
        jdbc.update("""
                insert into project_embed_tokens(project_id, token, created_by)
                values (?, ?, ?)
                on conflict (project_id) do update
                    set token = excluded.token,
                        created_by = excluded.created_by,
                        created_at = now()
                """, projectId, token, actorId);
    }

    public int deleteByProject(UUID projectId) {
        return jdbc.update("delete from project_embed_tokens where project_id = ?", projectId);
    }
}
