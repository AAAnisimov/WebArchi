package com.webarchi.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.webarchi.repo.AuditRepository;
import com.webarchi.repo.AuditRepository.AuditRow;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class AuditService {

    public record AuditEntry(long id, UUID projectId, UUID userId, String username, String action,
                             JsonNode details, Instant createdAt) {
    }

    private static final Logger log = LoggerFactory.getLogger(AuditService.class);

    private final AuditRepository audit;
    private final ObjectMapper mapper;

    public AuditService(AuditRepository audit, ObjectMapper mapper) {
        this.audit = audit;
        this.mapper = mapper;
    }

    /**
     * Records an audit entry. Key/value pairs become the JSON details object.
     * Audit failures must never break the business operation.
     */
    public void record(UUID projectId, UUID userId, String action, Object... keyValues) {
        try {
            Map<String, Object> details = new LinkedHashMap<>();
            for (int i = 0; i + 1 < keyValues.length; i += 2) {
                details.put(String.valueOf(keyValues[i]), keyValues[i + 1]);
            }
            String json = details.isEmpty() ? null : mapper.writeValueAsString(details);
            audit.insert(projectId, userId, action, json);
        } catch (Exception e) {
            log.warn("Failed to record audit event {}: {}", action, e.getMessage());
        }
    }

    public List<AuditEntry> listProject(UUID projectId, int rawLimit) {
        int limit = Math.max(1, Math.min(500, rawLimit));
        List<AuditEntry> result = new ArrayList<>();
        for (AuditRow row : audit.listByProject(projectId, limit)) {
            JsonNode details = null;
            if (row.detailsJson() != null && !row.detailsJson().isBlank()) {
                try {
                    details = mapper.readTree(row.detailsJson());
                } catch (Exception e) {
                    details = null;
                }
            }
            result.add(new AuditEntry(row.id(), row.projectId(), row.userId(), row.username(),
                    row.action(), details, row.createdAt()));
        }
        return result;
    }
}
