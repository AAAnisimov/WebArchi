package com.webarchi.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.webarchi.cluster.PostgresEventBus;
import com.webarchi.model.ModelOps;
import com.webarchi.repo.ProjectModelRepository;
import com.webarchi.repo.ProjectRepository;
import com.webarchi.repo.ProjectRepository.ProjectRow;
import com.webarchi.repo.UserRepository.UserRow;
import com.webarchi.web.ApiException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;

import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * In-memory collaboration rooms. Operations are serialized through the room monitor,
 * persisted synchronously (operation log + snapshot) and then broadcast to all clients.
 * Single instance only: for horizontal scaling a broker (e.g. Redis) is required.
 */
@Service
public class RoomManager {

    private static final Logger log = LoggerFactory.getLogger(RoomManager.class);

    public record UserInfo(UUID userId, String username, String displayName, String color) {
    }

    public static final class Room {
        public final UUID projectId;
        ObjectNode state;
        long seq;
        final Map<UUID, UserInfo> online = new LinkedHashMap<>();
        final Map<UUID, UserInfo> remoteUsers = new HashMap<>();
        final Map<UUID, ObjectNode> presenceByUser = new HashMap<>();
        final Map<UUID, Set<WebSocketSession>> sessionsByUser = new HashMap<>();
        final Map<WebSocketSession, UserInfo> sessionUsers = new HashMap<>();
        final Map<WebSocketSession, String> sessionRoles = new HashMap<>();

        Room(UUID projectId, ObjectNode state, long seq) {
            this.projectId = projectId;
            this.state = state;
            this.seq = seq;
        }
    }

    private final ConcurrentHashMap<UUID, Room> rooms = new ConcurrentHashMap<>();
    private final ProjectRepository projects;
    private final ProjectModelRepository models;
    private final ModelPersistenceService persistence;
    private final ObjectMapper mapper;
    private final ObjectProvider<PostgresEventBus> clusterProvider;

    public RoomManager(ProjectRepository projects, ProjectModelRepository models,
                       ModelPersistenceService persistence, ObjectMapper mapper,
                       ObjectProvider<PostgresEventBus> clusterProvider) {
        this.projects = projects;
        this.models = models;
        this.persistence = persistence;
        this.mapper = mapper;
        this.clusterProvider = clusterProvider;
    }

    private PostgresEventBus cluster() {
        return clusterProvider == null ? null : clusterProvider.getIfAvailable();
    }

    private void publish(ObjectNode event) {
        PostgresEventBus bus = cluster();
        if (bus != null) {
            bus.publish(event);
        }
    }

    public UserInfo userInfo(UserRow user) {
        return new UserInfo(user.id(), user.username(), user.displayName(), colorFor(user.id()));
    }

    public static String colorFor(UUID userId) {
        int hue = (int) ((userId.hashCode() & 0x7fffffffL) % 360);
        return "hsl(" + hue + ", 70%, 55%)";
    }

    private Room getOrLoad(UUID projectId) {
        Room existing = rooms.get(projectId);
        if (existing != null) {
            return existing;
        }
        return rooms.computeIfAbsent(projectId, this::loadRoom);
    }

    private Room loadRoom(UUID projectId) {
        ProjectRow row = projects.findById(projectId)
                .orElseThrow(() -> ApiException.notFound("Проект не найден"));
        ObjectNode state = models.loadModel(projectId, row.name());
        return new Room(projectId, state, row.seq());
    }

    public void join(UUID projectId, WebSocketSession session, UserInfo user, String role) {
        Room room;
        try {
            room = getOrLoad(projectId);
        } catch (ApiException e) {
            closeQuietly(session, CloseStatus.POLICY_VIOLATION);
            return;
        }
        boolean announce;
        synchronized (room) {
            room.sessionUsers.put(session, user);
            room.sessionRoles.put(session, role);
            room.sessionsByUser.computeIfAbsent(user.userId(), k -> new LinkedHashSet<>()).add(session);
            boolean firstLocal = room.online.putIfAbsent(user.userId(), user) == null;
            announce = firstLocal && !room.remoteUsers.containsKey(user.userId());
            sendSnapshot(room, session, user, role);
            if (announce) {
                broadcast(room, joinMessage(user), session);
            }
        }
        if (announce) {
            ObjectNode event = mapper.createObjectNode();
            event.put("kind", "join");
            event.put("projectId", projectId.toString());
            event.set("user", userNode(user));
            publish(event);
        }
        if (cluster() != null) {
            // Ask other instances to re-announce their local users so a freshly created room
            // knows about participants connected elsewhere.
            ObjectNode query = mapper.createObjectNode();
            query.put("kind", "query");
            query.put("projectId", projectId.toString());
            publish(query);
        }
    }

    public void leave(UUID projectId, WebSocketSession session) {
        Room room = rooms.get(projectId);
        if (room == null) {
            return;
        }
        boolean announce = false;
        UUID leftUserId = null;
        synchronized (room) {
            UserInfo user = room.sessionUsers.remove(session);
            room.sessionRoles.remove(session);
            if (user == null) {
                return;
            }
            Set<WebSocketSession> sessions = room.sessionsByUser.get(user.userId());
            if (sessions != null) {
                sessions.remove(session);
                if (sessions.isEmpty()) {
                    room.sessionsByUser.remove(user.userId());
                    room.online.remove(user.userId());
                    if (!room.remoteUsers.containsKey(user.userId())) {
                        room.presenceByUser.remove(user.userId());
                        broadcast(room, leaveMessage(user.userId()), null);
                        announce = true;
                        leftUserId = user.userId();
                    }
                }
            }
        }
        if (announce && leftUserId != null) {
            ObjectNode event = mapper.createObjectNode();
            event.put("kind", "leave");
            event.put("projectId", projectId.toString());
            event.put("userId", leftUserId.toString());
            publish(event);
        }
    }

    public void handleBatch(UUID projectId, WebSocketSession session, JsonNode message) {
        Room room = rooms.get(projectId);
        if (room == null) {
            return;
        }
        String clientOpId = textOrNull(message.get("clientOpId"));
        synchronized (room) {
            UserInfo user = room.sessionUsers.get(session);
            String role = room.sessionRoles.get(session);
            if (user == null || role == null) {
                return;
            }
            if (!ProjectService.ROLE_OWNER.equals(role) && !ProjectService.ROLE_EDITOR.equals(role)) {
                sendError(session, "Нет прав на редактирование: проект открыт в режиме просмотра", clientOpId);
                return;
            }
            JsonNode primitives = message.get("primitives");
            if (primitives == null || !primitives.isArray()) {
                sendError(session, "Некорректная операция", clientOpId);
                return;
            }
            if (cluster() != null) {
                ModelPersistenceService.CommitResult result;
                try {
                    result = persistence.commitBatch(projectId, room.state, room.seq, primitives,
                            user.userId(), textOrNull(message.get("batchId")), clientOpId, mapper);
                } catch (IllegalArgumentException e) {
                    sendError(session, e.getMessage(), clientOpId);
                    return;
                } catch (ApiException e) {
                    sendError(session, e.getMessage(), clientOpId);
                    return;
                } catch (Exception e) {
                    log.error("Failed to persist batch for project {}", projectId, e);
                    sendError(session, "Не удалось сохранить изменения, попробуйте ещё раз", clientOpId);
                    return;
                }
                room.state = result.state();
                room.seq = result.seq();
                broadcast(room, result.message(), null);
                publishBatch(projectId, result.message());
                return;
            }
            ObjectNode next;
            try {
                next = room.state.deepCopy();
                ModelOps.applyBatch(next, primitives);
            } catch (IllegalArgumentException e) {
                sendError(session, e.getMessage(), clientOpId);
                return;
            }
            long newSeq = room.seq + 1;
            ObjectNode op = mapper.createObjectNode();
            op.put("type", "batch");
            op.put("seq", newSeq);
            op.put("projectId", projectId.toString());
            op.put("actorId", user.userId().toString());
            String batchId = textOrNull(message.get("batchId"));
            if (batchId != null) {
                op.put("batchId", batchId);
            }
            if (clientOpId != null) {
                op.put("clientOpId", clientOpId);
            }
            op.set("primitives", primitives.deepCopy());
            op.put("createdAt", Instant.now().toString());

            String opJson;
            try {
                opJson = mapper.writeValueAsString(op);
            } catch (IOException e) {
                log.error("Failed to serialize batch for project {}", projectId, e);
                sendError(session, "Внутренняя ошибка сериализации", clientOpId);
                return;
            }
            try {
                persistence.saveBatch(projectId, newSeq, user.userId(), clientOpId, opJson,
                        room.state, next, primitives);
            } catch (Exception e) {
                log.error("Failed to persist batch for project {}", projectId, e);
                sendError(session, "Не удалось сохранить изменения, попробуйте ещё раз", clientOpId);
                return;
            }
            room.state = next;
            room.seq = newSeq;
            broadcast(room, op, null);
        }
    }

    public void handlePresence(UUID projectId, WebSocketSession session, JsonNode message) {
        Room room = rooms.get(projectId);
        if (room == null) {
            return;
        }
        synchronized (room) {
            UserInfo user = room.sessionUsers.get(session);
            if (user == null) {
                return;
            }
            ObjectNode current = room.presenceByUser.computeIfAbsent(user.userId(), k -> mapper.createObjectNode());
            if (message.has("cursor")) {
                JsonNode cursor = message.get("cursor");
                if (cursor == null || cursor.isNull()) {
                    current.remove("cursor");
                } else {
                    current.set("cursor", cursor.deepCopy());
                }
            }
            if (message.has("selection")) {
                JsonNode selection = message.get("selection");
                if (selection == null || selection.isNull()) {
                    current.remove("selection");
                } else {
                    current.set("selection", selection.deepCopy());
                }
            }
            ObjectNode out = mapper.createObjectNode();
            out.put("type", "presence");
            out.put("userId", user.userId().toString());
            if (current.has("cursor")) {
                out.set("cursor", current.get("cursor"));
            }
            if (current.has("selection")) {
                out.set("selection", current.get("selection"));
            }
            broadcast(room, out, session);
            ObjectNode event = mapper.createObjectNode();
            event.put("kind", "presence");
            event.put("projectId", projectId.toString());
            event.put("userId", user.userId().toString());
            if (current.has("cursor")) {
                event.set("cursor", current.get("cursor").deepCopy());
            } else {
                event.putNull("cursor");
            }
            if (current.has("selection")) {
                event.set("selection", current.get("selection").deepCopy());
            } else {
                event.putNull("selection");
            }
            publish(event);
        }
    }

    public void resync(UUID projectId, WebSocketSession session) {
        Room room = rooms.get(projectId);
        if (room == null) {
            return;
        }
        synchronized (room) {
            UserInfo user = room.sessionUsers.get(session);
            String role = room.sessionRoles.get(session);
            if (user != null && role != null) {
                sendSnapshot(room, session, user, role);
            }
        }
    }

    /**
     * Replaces the whole model (used by .archimate import). Connected clients receive a
     * "modelReplaced" message with the full new model and a new sequence number.
     */
    public long importModel(UUID projectId, UUID actorId, ObjectNode newModel) {
        Room room = getOrLoad(projectId);
        long newSeq;
        synchronized (room) {
            if (cluster() != null) {
                ModelPersistenceService.CommitResult result = persistence.commitImport(projectId, newModel, actorId, mapper);
                newSeq = result.seq();
                room.state = result.state();
                room.seq = newSeq;
                broadcast(room, result.message(), null);
            } else {
                newSeq = room.seq + 1;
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
                    persistence.saveImport(projectId, newSeq, actorId, payloadJson, state);
                    room.state = state;
                    room.seq = newSeq;
                } catch (IOException e) {
                    throw new IllegalStateException("Не удалось сохранить импортированную модель", e);
                }
                broadcast(room, msg, null);
            }
        }
        if (cluster() != null) {
            ObjectNode event = mapper.createObjectNode();
            event.put("kind", "reload");
            event.put("projectId", projectId.toString());
            event.put("seq", newSeq);
            publish(event);
        }
        return newSeq;
    }

    public void updateAccess(UUID projectId, UUID userId) {
        kickUser(projectId, userId, "Доступ к проекту изменён");
    }

    public void kickUser(UUID projectId, UUID userId, String reason) {
        kickUserLocal(projectId, userId, reason);
        ObjectNode event = mapper.createObjectNode();
        event.put("kind", "kick");
        event.put("projectId", projectId.toString());
        event.put("userId", userId.toString());
        event.put("reason", reason);
        publish(event);
    }

    private void kickUserLocal(UUID projectId, UUID userId, String reason) {
        Room room = rooms.get(projectId);
        if (room == null) {
            return;
        }
        List<WebSocketSession> toClose = new ArrayList<>();
        synchronized (room) {
            Set<WebSocketSession> sessions = room.sessionsByUser.get(userId);
            if (sessions != null) {
                toClose.addAll(sessions);
            }
        }
        ObjectNode kick = mapper.createObjectNode();
        kick.put("type", "kicked");
        kick.put("reason", reason);
        CloseStatus status = new CloseStatus(4403, truncate(reason));
        for (WebSocketSession s : toClose) {
            send(s, kick);
            closeQuietly(s, status);
        }
    }

    public void closeProject(UUID projectId) {
        closeProjectLocal(projectId);
        ObjectNode event = mapper.createObjectNode();
        event.put("kind", "deleted");
        event.put("projectId", projectId.toString());
        publish(event);
    }

    private void closeProjectLocal(UUID projectId) {
        Room room = rooms.remove(projectId);
        if (room == null) {
            return;
        }
        List<WebSocketSession> toClose;
        synchronized (room) {
            toClose = new ArrayList<>(room.sessionUsers.keySet());
        }
        ObjectNode msg = mapper.createObjectNode();
        msg.put("type", "projectDeleted");
        CloseStatus status = new CloseStatus(4404, "Проект удалён");
        for (WebSocketSession s : toClose) {
            send(s, msg);
            closeQuietly(s, status);
        }
    }

    /**
     * Closes all WebSocket sessions of a user (on this and other clustered instances) with
     * close code 4001; the client reconnects using its current token, which will be rejected
     * if the token was revoked (e.g. after a password change).
     */
    public void disconnectUser(UUID userId, String reason) {
        disconnectUserLocal(userId, reason);
        ObjectNode event = mapper.createObjectNode();
        event.put("kind", "logout");
        event.put("userId", userId.toString());
        event.put("reason", reason);
        publish(event);
    }

    private void disconnectUserLocal(UUID userId, String reason) {
        CloseStatus status = new CloseStatus(4001, truncate(reason));
        for (Room room : rooms.values()) {
            List<WebSocketSession> toClose = new ArrayList<>();
            synchronized (room) {
                Set<WebSocketSession> sessions = room.sessionsByUser.get(userId);
                if (sessions != null) {
                    toClose.addAll(sessions);
                }
            }
            for (WebSocketSession session : toClose) {
                closeQuietly(session, status);
            }
        }
    }

    public void broadcastProjectRenamed(UUID projectId, String name) {
        broadcastProjectRenamedLocal(projectId, name);
        ObjectNode event = mapper.createObjectNode();
        event.put("kind", "rename");
        event.put("projectId", projectId.toString());
        event.put("name", name);
        publish(event);
    }

    private void broadcastProjectRenamedLocal(UUID projectId, String name) {
        Room room = rooms.get(projectId);
        if (room == null) {
            return;
        }
        synchronized (room) {
            ObjectNode msg = mapper.createObjectNode();
            msg.put("type", "projectRenamed");
            msg.put("name", name);
            broadcast(room, msg, null);
        }
    }

    // ------------------------------------------------------------------ cluster events

    public void handleClusterEvent(JsonNode event) {
        String kind = event.path("kind").asText("");
        UUID projectId = uuidOrNull(event, "projectId");
        if (projectId == null) {
            return;
        }
        switch (kind) {
            case "batch" -> {
                Room room = rooms.get(projectId);
                JsonNode op = event.path("op");
                long seq = op.path("seq").asLong();
                if (room == null || seq <= 0 || !op.path("primitives").isArray()) {
                    return;
                }
                synchronized (room) {
                    if (seq <= room.seq) {
                        return;
                    }
                    if (seq == room.seq + 1) {
                        try {
                            ObjectNode next = room.state.deepCopy();
                            ModelOps.applyBatch(next, op.get("primitives"));
                            room.state = next;
                            room.seq = seq;
                            broadcast(room, op, null);
                            return;
                        } catch (RuntimeException e) {
                            log.warn("Failed to apply remote batch {} for project {}: {}", seq, projectId, e.getMessage());
                        }
                    }
                    reloadRoomFromDb(room);
                }
            }
            case "reload" -> {
                Room room = rooms.get(projectId);
                if (room == null) {
                    return;
                }
                long seq = event.path("seq").asLong(0);
                synchronized (room) {
                    if (seq > room.seq) {
                        reloadRoomFromDb(room);
                    }
                }
            }
            case "join" -> {
                Room room = rooms.get(projectId);
                JsonNode userJson = event.path("user");
                UUID userId = uuidOrNull(userJson, "userId");
                if (room == null || userId == null) {
                    return;
                }
                UserInfo user = new UserInfo(
                        userId,
                        userJson.path("username").asText(""),
                        userJson.path("displayName").asText(""),
                        userJson.path("color").asText("#888888"));
                synchronized (room) {
                    boolean added = room.remoteUsers.putIfAbsent(userId, user) == null;
                    if (added && !room.online.containsKey(userId)) {
                        broadcast(room, joinMessage(user), null);
                    }
                }
            }
            case "leave" -> {
                Room room = rooms.get(projectId);
                UUID userId = uuidOrNull(event, "userId");
                if (room == null || userId == null) {
                    return;
                }
                synchronized (room) {
                    if (room.remoteUsers.remove(userId) != null && !room.online.containsKey(userId)) {
                        room.presenceByUser.remove(userId);
                        broadcast(room, leaveMessage(userId), null);
                    }
                }
            }
            case "presence" -> {
                Room room = rooms.get(projectId);
                UUID userId = uuidOrNull(event, "userId");
                if (room == null || userId == null) {
                    return;
                }
                synchronized (room) {
                    ObjectNode current = room.presenceByUser.computeIfAbsent(userId, k -> mapper.createObjectNode());
                    if (event.has("cursor")) {
                        JsonNode cursor = event.get("cursor");
                        if (cursor.isNull()) {
                            current.remove("cursor");
                        } else {
                            current.set("cursor", cursor.deepCopy());
                        }
                    }
                    if (event.has("selection")) {
                        JsonNode selection = event.get("selection");
                        if (selection.isNull()) {
                            current.remove("selection");
                        } else {
                            current.set("selection", selection.deepCopy());
                        }
                    }
                    ObjectNode out = mapper.createObjectNode();
                    out.put("type", "presence");
                    out.put("userId", userId.toString());
                    if (current.has("cursor")) {
                        out.set("cursor", current.get("cursor").deepCopy());
                    }
                    if (current.has("selection")) {
                        out.set("selection", current.get("selection").deepCopy());
                    }
                    broadcast(room, out, null);
                }
            }
            case "query" -> {
                Room room = rooms.get(projectId);
                if (room == null) {
                    return;
                }
                List<UserInfo> localUsers;
                synchronized (room) {
                    localUsers = new ArrayList<>(room.online.values());
                }
                for (UserInfo localUser : localUsers) {
                    ObjectNode join = mapper.createObjectNode();
                    join.put("kind", "join");
                    join.put("projectId", projectId.toString());
                    join.set("user", userNode(localUser));
                    publish(join);
                }
            }
            case "rename" -> broadcastProjectRenamedLocal(projectId, event.path("name").asText(""));
            case "deleted" -> closeProjectLocal(projectId);
            case "kick" -> {
                UUID userId = uuidOrNull(event, "userId");
                if (userId != null) {
                    kickUserLocal(projectId, userId, event.path("reason").asText("Доступ к проекту изменён"));
                }
            }
            case "logout" -> {
                UUID userId = uuidOrNull(event, "userId");
                if (userId != null) {
                    disconnectUserLocal(userId, event.path("reason").asText("Сессия завершена"));
                }
            }
            default -> {
                // ignore unknown cluster event kinds
            }
        }
    }

    private void reloadRoomFromDb(Room room) {
        try {
            ProjectRow row = projects.findById(room.projectId).orElse(null);
            if (row == null) {
                return;
            }
            ObjectNode state = models.loadModel(room.projectId, row.name());
            room.state = state;
            room.seq = row.seq();
            ObjectNode msg = mapper.createObjectNode();
            msg.put("type", "modelReplaced");
            msg.put("seq", row.seq());
            msg.put("projectId", room.projectId.toString());
            msg.set("model", state.deepCopy());
            msg.put("createdAt", Instant.now().toString());
            broadcast(room, msg, null);
        } catch (Exception e) {
            log.warn("Failed to reload project {} from database: {}", room.projectId, e.getMessage());
        }
    }

    private void publishBatch(UUID projectId, ObjectNode op) {
        PostgresEventBus bus = cluster();
        if (bus == null) {
            return;
        }
        ObjectNode event = mapper.createObjectNode();
        event.put("kind", "batch");
        event.put("projectId", projectId.toString());
        event.set("op", op);
        if (!bus.publishWithSizeCheck(event)) {
            ObjectNode reload = mapper.createObjectNode();
            reload.put("kind", "reload");
            reload.put("projectId", projectId.toString());
            reload.put("seq", op.path("seq").asLong());
            bus.publish(reload);
        }
    }

    private static UUID uuidOrNull(JsonNode node, String field) {
        if (node == null) {
            return null;
        }
        String value = node.path(field).asText("");
        if (value.isEmpty()) {
            return null;
        }
        try {
            return UUID.fromString(value);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private void sendSnapshot(Room room, WebSocketSession session, UserInfo user, String role) {
        ObjectNode msg = mapper.createObjectNode();
        msg.put("type", "snapshot");
        msg.put("projectId", room.projectId.toString());
        msg.put("seq", room.seq);
        msg.put("role", role);
        msg.set("model", room.state.deepCopy());
        msg.set("you", userNode(user));
        var users = msg.putArray("users");
        Map<UUID, UserInfo> allUsers = new LinkedHashMap<>(room.online);
        for (Map.Entry<UUID, UserInfo> entry : room.remoteUsers.entrySet()) {
            allUsers.putIfAbsent(entry.getKey(), entry.getValue());
        }
        for (UserInfo u : allUsers.values()) {
            ObjectNode node = users.addObject();
            node.put("userId", u.userId().toString());
            node.put("username", u.username());
            node.put("displayName", u.displayName());
            node.put("color", u.color());
            ObjectNode presence = room.presenceByUser.get(u.userId());
            if (presence != null && !presence.isEmpty()) {
                node.set("presence", presence.deepCopy());
            }
        }
        send(session, msg);
    }

    private ObjectNode userNode(UserInfo user) {
        ObjectNode node = mapper.createObjectNode();
        node.put("userId", user.userId().toString());
        node.put("username", user.username());
        node.put("displayName", user.displayName());
        node.put("color", user.color());
        return node;
    }

    private ObjectNode joinMessage(UserInfo user) {
        ObjectNode msg = mapper.createObjectNode();
        msg.put("type", "userJoined");
        msg.set("user", userNode(user));
        return msg;
    }

    private ObjectNode leaveMessage(UUID userId) {
        ObjectNode msg = mapper.createObjectNode();
        msg.put("type", "userLeft");
        msg.put("userId", userId.toString());
        return msg;
    }

    private void sendError(WebSocketSession session, String message, String clientOpId) {
        ObjectNode msg = mapper.createObjectNode();
        msg.put("type", "error");
        msg.put("message", message == null ? "Ошибка" : message);
        if (clientOpId != null) {
            msg.put("clientOpId", clientOpId);
        }
        send(session, msg);
    }

    private void broadcast(Room room, JsonNode message, WebSocketSession except) {
        for (WebSocketSession session : room.sessionUsers.keySet()) {
            if (except != null && except.equals(session)) {
                continue;
            }
            send(session, message);
        }
    }

    private void send(WebSocketSession session, JsonNode message) {
        try {
            synchronized (session) {
                if (session.isOpen()) {
                    session.sendMessage(new TextMessage(message.toString()));
                }
            }
        } catch (Exception e) {
            log.debug("Failed to send message to session {}: {}", session.getId(), e.getMessage());
        }
    }

    private void closeQuietly(WebSocketSession session, CloseStatus status) {
        try {
            synchronized (session) {
                if (session.isOpen()) {
                    session.close(status);
                }
            }
        } catch (Exception ignored) {
            // ignore
        }
    }

    private static String textOrNull(JsonNode node) {
        if (node == null || node.isNull() || !node.isTextual()) {
            return null;
        }
        return node.asText();
    }

    private static String truncate(String reason) {
        if (reason == null) {
            return null;
        }
        byte[] bytes = reason.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        if (bytes.length <= 120) {
            return reason;
        }
        return new String(bytes, 0, 120, java.nio.charset.StandardCharsets.UTF_8);
    }
}
