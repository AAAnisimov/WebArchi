package com.webarchi.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.webarchi.model.ModelOps;
import com.webarchi.repo.ModelOpRepository;
import com.webarchi.repo.ProjectModelRepository;
import com.webarchi.repo.ProjectRepository;
import com.webarchi.repo.ProjectRepository.ProjectRow;
import com.webarchi.web.ApiException;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.IOException;
import java.sql.PreparedStatement;
import java.time.Instant;
import java.util.UUID;

@Service
public class ModelPersistenceService {

    public record CommitResult(long seq, ObjectNode state, ObjectNode message) {
    }

    private final ModelOpRepository ops;
    private final ProjectRepository projects;
    private final ProjectModelRepository models;
    private final JdbcTemplate jdbc;

    public ModelPersistenceService(ModelOpRepository ops, ProjectRepository projects,
                                   ProjectModelRepository models, JdbcTemplate jdbc) {
        this.ops = ops;
        this.projects = projects;
        this.models = models;
        this.jdbc = jdbc;
    }

    /** Single-instance batch commit: operation journal + incremental model delta + seq. */
    @Transactional
    public void saveBatch(UUID projectId, long seq, UUID actorId, String clientOpId, String payloadJson,
                          ObjectNode beforeState, ObjectNode afterState, JsonNode primitives) {
        ops.insert(projectId, seq, actorId, clientOpId, payloadJson, Instant.now());
        models.persistDelta(projectId, beforeState, afterState, primitives);
        projects.updateSeq(projectId, seq);
    }

    /** Single-instance full model replacement (import): operation journal + replaced tables + seq. */
    @Transactional
    public void saveImport(UUID projectId, long seq, UUID actorId, String payloadJson, ObjectNode state) {
        ops.insert(projectId, seq, actorId, null, payloadJson, Instant.now());
        models.replaceModel(projectId, state);
        projects.updateSeq(projectId, seq);
    }

    /**
     * Cluster batch commit under a PostgreSQL advisory lock per project; the batch is applied to
     * the latest committed state and only the affected normalized rows are written.
     */
    @Transactional
    public CommitResult commitBatch(UUID projectId, ObjectNode roomState, long roomSeq, JsonNode primitives,
                                    UUID actorId, String batchId, String clientOpId, ObjectMapper mapper) {
        lockProject(projectId);
        long dbSeq = projects.findSeq(projectId)
                .orElseThrow(() -> ApiException.notFound("Проект не найден"));
        ObjectNode base;
        try {
            if (roomState != null && dbSeq == roomSeq) {
                base = roomState.deepCopy();
            } else {
                ProjectRow row = projects.findById(projectId)
                        .orElseThrow(() -> ApiException.notFound("Проект не найден"));
                base = models.loadModel(projectId, row.name());
            }
        } catch (ApiException e) {
            throw e;
        } catch (RuntimeException e) {
            throw new IllegalStateException("Не удалось прочитать модель проекта", e);
        }

        ObjectNode next = base.deepCopy();
        ModelOps.applyBatch(next, primitives);
        long newSeq = dbSeq + 1;
        ObjectNode op = mapper.createObjectNode();
        op.put("type", "batch");
        op.put("seq", newSeq);
        op.put("projectId", projectId.toString());
        op.put("actorId", actorId == null ? null : actorId.toString());
        if (batchId != null) {
            op.put("batchId", batchId);
        }
        if (clientOpId != null) {
            op.put("clientOpId", clientOpId);
        }
        op.set("primitives", primitives.deepCopy());
        op.put("createdAt", Instant.now().toString());
        try {
            String opJson = mapper.writeValueAsString(op);
            ops.insert(projectId, newSeq, actorId, clientOpId, opJson, Instant.now());
            models.persistDelta(projectId, base, next, primitives);
            projects.updateSeq(projectId, newSeq);
        } catch (IOException e) {
            throw new IllegalStateException("Не удалось сериализовать операцию", e);
        }
        return new CommitResult(newSeq, next, op);
    }

    /**
     * Cluster full model replacement under the same per-project advisory lock.
     */
    @Transactional
    public CommitResult commitImport(UUID projectId, ObjectNode newModel, UUID actorId, ObjectMapper mapper) {
        lockProject(projectId);
        long dbSeq = projects.findSeq(projectId)
                .orElseThrow(() -> ApiException.notFound("Проект не найден"));
        long newSeq = dbSeq + 1;
        ObjectNode state = ModelOps.normalize(newModel, "Model");
        ObjectNode msg = mapper.createObjectNode();
        msg.put("type", "modelReplaced");
        msg.put("seq", newSeq);
        msg.put("projectId", projectId.toString());
        if (actorId != null) {
            msg.put("actorId", actorId.toString());
        }
        msg.set("model", state.deepCopy());
        msg.put("createdAt", Instant.now().toString());
        try {
            String payloadJson = mapper.writeValueAsString(msg);
            ops.insert(projectId, newSeq, actorId, null, payloadJson, Instant.now());
            models.replaceModel(projectId, state);
            projects.updateSeq(projectId, newSeq);
        } catch (IOException e) {
            throw new IllegalStateException("Не удалось сохранить импортированную модель", e);
        }
        return new CommitResult(newSeq, state, msg);
    }

    private void lockProject(UUID projectId) {
        long key = projectId.getMostSignificantBits() ^ Long.rotateLeft(projectId.getLeastSignificantBits(), 1);
        jdbc.execute((ConnectionCallback<Void>) connection -> {
            try (PreparedStatement ps = connection.prepareStatement("select pg_advisory_xact_lock(?)")) {
                ps.setLong(1, key);
                ps.execute();
            }
            return null;
        });
    }
}
