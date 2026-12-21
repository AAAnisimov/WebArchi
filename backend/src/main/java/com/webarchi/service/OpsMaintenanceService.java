package com.webarchi.service;

import com.webarchi.repo.ModelOpRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.temporal.ChronoUnit;

/**
 * Keeps the model_ops journal bounded: removes old entries and caps the number of
 * journal rows per project. The current model snapshot (projects.model) is not affected.
 */
@Service
public class OpsMaintenanceService {

    private static final Logger log = LoggerFactory.getLogger(OpsMaintenanceService.class);

    private final ModelOpRepository ops;
    private final boolean enabled;
    private final long maxAgeDays;
    private final int maxOpsPerProject;

    public OpsMaintenanceService(ModelOpRepository ops,
                                 @Value("${app.ops-retention.enabled:true}") boolean enabled,
                                 @Value("${app.ops-retention.max-age-days:180}") long maxAgeDays,
                                 @Value("${app.ops-retention.max-ops-per-project:2000}") int maxOpsPerProject) {
        this.ops = ops;
        this.enabled = enabled;
        this.maxAgeDays = Math.max(1, maxAgeDays);
        this.maxOpsPerProject = Math.max(1, maxOpsPerProject);
    }

    @Scheduled(fixedDelayString = "${app.ops-retention.interval-ms:3600000}",
            initialDelayString = "${app.ops-retention.initial-delay-ms:60000}")
    public void prune() {
        if (!enabled) {
            return;
        }
        try {
            int byAge = ops.deleteOlderThan(Instant.now().minus(maxAgeDays, ChronoUnit.DAYS));
            int byCount = ops.prunePerProject(maxOpsPerProject);
            if (byAge + byCount > 0) {
                log.info("Pruned model_ops: {} older than {} days, {} over {} rows per project",
                        byAge, maxAgeDays, byCount, maxOpsPerProject);
            }
        } catch (Exception e) {
            log.warn("Failed to prune model_ops journal: {}", e.getMessage());
        }
    }
}
