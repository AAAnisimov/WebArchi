package com.webarchi.repo;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.Optional;
import java.util.UUID;

@Repository
public class EditorStateRepository {

    public record EditorStateRow(UUID viewId, String viewportsJson) {
    }

    private final JdbcTemplate jdbc;

    public EditorStateRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<EditorStateRow> find(UUID userId, UUID projectId) {
        return jdbc.query("""
                select view_id, viewports::text as viewports_json
                from user_editor_state
                where user_id = ? and project_id = ?
                """, (rs, i) -> new EditorStateRow(
                rs.getObject("view_id", UUID.class),
                rs.getString("viewports_json")), userId, projectId).stream().findFirst();
    }

    public void upsert(UUID userId, UUID projectId, UUID viewId, String viewportsJson) {
        jdbc.update("""
                insert into user_editor_state(user_id, project_id, view_id, viewports, updated_at)
                values (?, ?, cast(? as uuid), cast(? as jsonb), now())
                on conflict (user_id, project_id) do update
                set view_id = excluded.view_id,
                    viewports = excluded.viewports,
                    updated_at = now()
                """, userId, projectId, viewId == null ? null : viewId.toString(), viewportsJson);
    }
}
