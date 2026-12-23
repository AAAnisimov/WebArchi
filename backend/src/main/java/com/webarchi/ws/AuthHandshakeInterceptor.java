package com.webarchi.ws;

import com.webarchi.repo.UserRepository;
import com.webarchi.repo.UserRepository.UserRow;
import com.webarchi.security.TokenService;
import com.webarchi.service.ProjectService;
import com.webarchi.service.RoomManager;
import com.webarchi.web.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.stereotype.Component;
import org.springframework.util.MultiValueMap;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.server.HandshakeInterceptor;
import org.springframework.web.util.UriComponentsBuilder;

import java.net.URI;
import java.util.Map;
import java.util.UUID;

@Component
public class AuthHandshakeInterceptor implements HandshakeInterceptor {

    private final TokenService tokens;
    private final UserRepository users;
    private final ProjectService projects;
    private final RoomManager rooms;

    public AuthHandshakeInterceptor(TokenService tokens, UserRepository users,
                                    ProjectService projects, RoomManager rooms) {
        this.tokens = tokens;
        this.users = users;
        this.projects = projects;
        this.rooms = rooms;
    }

    @Override
    public boolean beforeHandshake(ServerHttpRequest request, ServerHttpResponse response,
                                   WebSocketHandler wsHandler, Map<String, Object> attributes) {
        try {
            URI uri = request.getURI();
            String path = uri.getPath();
            String prefix = "/ws/projects/";
            if (!path.startsWith(prefix)) {
                return reject(response);
            }
            String projectPart = path.substring(prefix.length());
            int slash = projectPart.indexOf('/');
            if (slash >= 0) {
                projectPart = projectPart.substring(0, slash);
            }
            UUID projectId = UUID.fromString(projectPart);
            MultiValueMap<String, String> params = UriComponentsBuilder.fromUri(uri).build().getQueryParams();
            String token = params.getFirst("token");
            TokenService.ParsedToken parsed = tokens.parse(token);
            if (parsed == null) {
                return reject(response);
            }
            UUID userId = parsed.userId();
            UserRow user = users.findById(userId).orElse(null);
            if (user == null || user.disabled()) {
                return reject(response);
            }
            Integer currentVersion = users.getTokenVersion(userId);
            if (currentVersion == null || currentVersion != parsed.version()) {
                return reject(response);
            }
            String role;
            try {
                role = projects.requireRole(projectId, userId);
            } catch (ApiException e) {
                return reject(response);
            }
            attributes.put("projectId", projectId);
            attributes.put("user", rooms.userInfo(user));
            attributes.put("role", role);
            return true;
        } catch (Exception e) {
            return reject(response);
        }
    }

    private boolean reject(ServerHttpResponse response) {
        response.setStatusCode(HttpStatus.FORBIDDEN);
        return false;
    }

    @Override
    public void afterHandshake(ServerHttpRequest request, ServerHttpResponse response,
                               WebSocketHandler wsHandler, Exception exception) {
        // nothing to do
    }
}
