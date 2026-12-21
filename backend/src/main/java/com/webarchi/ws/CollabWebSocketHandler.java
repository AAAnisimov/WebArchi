package com.webarchi.ws;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.webarchi.service.RoomManager;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;

import java.util.UUID;

@Component
public class CollabWebSocketHandler extends TextWebSocketHandler {

    private static final Logger log = LoggerFactory.getLogger(CollabWebSocketHandler.class);

    private final RoomManager rooms;
    private final ObjectMapper mapper;

    public CollabWebSocketHandler(RoomManager rooms, ObjectMapper mapper) {
        this.rooms = rooms;
        this.mapper = mapper;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        UUID projectId = (UUID) session.getAttributes().get("projectId");
        RoomManager.UserInfo user = (RoomManager.UserInfo) session.getAttributes().get("user");
        String role = (String) session.getAttributes().get("role");
        if (projectId == null || user == null || role == null) {
            closeQuietly(session, CloseStatus.POLICY_VIOLATION);
            return;
        }
        rooms.join(projectId, session, user, role);
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) {
        UUID projectId = (UUID) session.getAttributes().get("projectId");
        if (projectId == null) {
            return;
        }
        JsonNode node;
        try {
            node = mapper.readTree(message.getPayload());
        } catch (Exception e) {
            return;
        }
        if (node == null || !node.isObject()) {
            return;
        }
        String type = node.path("type").asText("");
        switch (type) {
            case "batch" -> rooms.handleBatch(projectId, session, node);
            case "presence" -> rooms.handlePresence(projectId, session, node);
            case "resync" -> rooms.resync(projectId, session);
            case "ping" -> sendPong(session);
            default -> log.debug("Unknown ws message type: {}", type);
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        UUID projectId = (UUID) session.getAttributes().get("projectId");
        if (projectId != null) {
            rooms.leave(projectId, session);
        }
    }

    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) {
        log.debug("WebSocket transport error: {}", exception.getMessage());
        closeQuietly(session, CloseStatus.SERVER_ERROR);
    }

    private void sendPong(WebSocketSession session) {
        try {
            synchronized (session) {
                if (session.isOpen()) {
                    session.sendMessage(new TextMessage("{\"type\":\"pong\"}"));
                }
            }
        } catch (Exception ignored) {
            // ignore
        }
    }

    private void closeQuietly(WebSocketSession session, CloseStatus status) {
        try {
            if (session.isOpen()) {
                session.close(status);
            }
        } catch (Exception ignored) {
            // ignore
        }
    }
}
