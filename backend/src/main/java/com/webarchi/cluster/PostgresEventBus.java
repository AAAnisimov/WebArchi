package com.webarchi.cluster;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.webarchi.service.RoomManager;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.postgresql.PGConnection;
import org.postgresql.PGNotification;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import javax.sql.DataSource;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.Statement;
import java.util.UUID;

/**
 * Cross-instance event bus built on PostgreSQL LISTEN/NOTIFY. It is enabled only when
 * {@code app.cluster.enabled=true}; in the default single-instance mode it is not created.
 * Events carry the originating instance id so an instance ignores its own notifications.
 */
@Component
@ConditionalOnProperty(name = "app.cluster.enabled", havingValue = "true")
public class PostgresEventBus {

    public static final String CHANNEL = "webarchi_events";
    private static final int MAX_PAYLOAD_BYTES = 7900;
    private static final Logger log = LoggerFactory.getLogger(PostgresEventBus.class);

    private final String instanceId = UUID.randomUUID().toString();
    private final DataSource dataSource;
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final RoomManager rooms;

    private volatile boolean running = true;
    private volatile Connection listenConnection;
    private Thread listenerThread;

    public PostgresEventBus(DataSource dataSource, JdbcTemplate jdbc, ObjectMapper mapper, RoomManager rooms) {
        this.dataSource = dataSource;
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.rooms = rooms;
    }

    @PostConstruct
    public void start() {
        listenerThread = new Thread(this::listenLoop, "webarchi-cluster-listener");
        listenerThread.setDaemon(true);
        listenerThread.start();
    }

    @PreDestroy
    public void stop() {
        running = false;
        Connection connection = listenConnection;
        if (connection != null) {
            try {
                connection.close();
            } catch (Exception ignored) {
                // ignore
            }
        }
        if (listenerThread != null) {
            listenerThread.interrupt();
        }
    }

    /**
     * @return true when the event was published; false when it exceeded the PostgreSQL NOTIFY size limit
     */
    public boolean publishWithSizeCheck(ObjectNode event) {
        event.put("origin", instanceId);
        try {
            String payload = mapper.writeValueAsString(event);
            if (payload.getBytes(StandardCharsets.UTF_8).length > MAX_PAYLOAD_BYTES) {
                return false;
            }
            jdbc.query("select pg_notify(?, ?)", rs -> null, CHANNEL, payload);
            return true;
        } catch (Exception e) {
            log.warn("Failed to publish cluster event: {}", e.getMessage());
            return false;
        }
    }

    public void publish(ObjectNode event) {
        if (!publishWithSizeCheck(event)) {
            log.warn("Cluster event {} exceeds NOTIFY payload limit", event.path("kind").asText(""));
        }
    }

    private void listenLoop() {
        while (running) {
            try (Connection connection = dataSource.getConnection()) {
                listenConnection = connection;
                connection.setAutoCommit(true);
                try (Statement statement = connection.createStatement()) {
                    statement.execute("LISTEN " + CHANNEL);
                }
                PGConnection pgConnection = connection.unwrap(PGConnection.class);
                log.info("Cluster event listener connected (instance {})", instanceId);
                while (running) {
                    PGNotification[] notifications = pgConnection.getNotifications(1000);
                    if (notifications != null) {
                        for (PGNotification notification : notifications) {
                            handle(notification.getParameter());
                        }
                    }
                }
            } catch (Exception e) {
                listenConnection = null;
                if (running) {
                    log.warn("Cluster listener disconnected: {}", e.getMessage());
                    try {
                        Thread.sleep(1000);
                    } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                        break;
                    }
                }
            }
        }
    }

    private void handle(String payload) {
        try {
            JsonNode event = mapper.readTree(payload);
            if (instanceId.equals(event.path("origin").asText(""))) {
                return;
            }
            rooms.handleClusterEvent(event);
        } catch (Exception e) {
            log.warn("Failed to handle cluster event: {}", e.getMessage());
        }
    }
}
