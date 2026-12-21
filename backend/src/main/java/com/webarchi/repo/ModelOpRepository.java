package com.webarchi.repo;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;

@Repository
public class ModelOpRepository {

    private final JdbcTemplate jdbc;

    public ModelOpRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void insert(UUID projectId, long seq, UUID actorId, String clientOpId, String payloadJson, Instant createdAt) {
        jdbc.update("insert into model_ops(project_id, seq, actor_id, client_op_id, payload, created_at) values (?, ?, ?, ?, cast(? as jsonb), ?)",
                projectId, seq, actorId, clientOpId, payloadJson, Timestamp.from(createdAt));
    }

    public int deleteOlderThan(Instant cutoff) {
        return jdbc.update("delete from model_ops where created_at < ?", Timestamp.from(cutoff));
    }

    public int prunePerProject(int keep) {
        if (keep < 1) {
            return 0;
        }
        return jdbc.update("""
                delete from model_ops
                where ctid in (
                    select ctid from (
                        select ctid, row_number() over (partition by project_id order by seq desc) as rn
                        from model_ops
                    ) ranked where rn > ?
                )
                """, keep);
    }

    public int pruneProject(UUID projectId, int keep) {
        if (keep < 1) {
            return 0;
        }
        return jdbc.update("""
                delete from model_ops
                where project_id = ? and ctid in (
                    select ctid from (
                        select ctid, row_number() over (partition by project_id order by seq desc) as rn
                        from model_ops where project_id = ?
                    ) ranked where rn > ?
                )
                """, projectId, projectId, keep);
    }

    public int countByProject(UUID projectId) {
        Integer count = jdbc.queryForObject("select count(*) from model_ops where project_id = ?", Integer.class, projectId);
        return count == null ? 0 : count;
    }
}
