package com.webarchi.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.webarchi.model.ArchiMateXml;
import com.webarchi.model.ModelIds;
import com.webarchi.model.ModelOps;
import com.webarchi.repo.EditorStateRepository;
import com.webarchi.repo.EmbedRepository;
import com.webarchi.repo.InviteRepository;
import com.webarchi.repo.InviteRepository.InviteRow;
import com.webarchi.repo.ModelOpRepository;
import com.webarchi.repo.ProjectModelRepository;
import com.webarchi.repo.ProjectRepository;
import com.webarchi.repo.ProjectRepository.MemberRow;
import com.webarchi.repo.ProjectRepository.ProjectRow;
import com.webarchi.repo.ProjectRepository.ProjectSummary;
import com.webarchi.repo.UserRepository;
import com.webarchi.repo.UserRepository.UserRow;
import com.webarchi.web.ApiException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.IOException;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

@Service
public class ProjectService {

    public static final String ROLE_OWNER = "OWNER";
    public static final String ROLE_EDITOR = "EDITOR";
    public static final String ROLE_VIEWER = "VIEWER";

    public record ProjectDetails(ProjectSummary project, List<MemberRow> members) {
    }

    public record ModelSnapshot(JsonNode model, long seq) {
    }

    public record InviteCreated(String token, UUID projectId, String role, Instant expiresAt) {
    }

    public record EditorState(String viewId, JsonNode viewports) {
    }

    public record EditorStateUpdate(String viewId, JsonNode viewports) {
    }

    public record AcceptedInvite(UUID projectId, String projectName, String role) {
    }

    public record EmbedSnapshot(UUID projectId, String projectName, JsonNode model, long seq) {
    }

    private final ProjectRepository projects;
    private final UserRepository users;
    private final InviteRepository invites;
    private final RoomManager rooms;
    private final ObjectMapper mapper;
    private final AuditService audit;
    private final ModelOpRepository ops;
    private final ProjectModelRepository models;
    private final EditorStateRepository editorStates;
    private final EmbedRepository embedTokens;

    public ProjectService(ProjectRepository projects, UserRepository users, InviteRepository invites,
                          RoomManager rooms, ObjectMapper mapper, AuditService audit, ModelOpRepository ops,
                          ProjectModelRepository models, EditorStateRepository editorStates,
                          EmbedRepository embedTokens) {
        this.projects = projects;
        this.users = users;
        this.invites = invites;
        this.rooms = rooms;
        this.mapper = mapper;
        this.audit = audit;
        this.ops = ops;
        this.models = models;
        this.editorStates = editorStates;
        this.embedTokens = embedTokens;
    }

    @Transactional
    public ProjectSummary createProject(UUID userId, String rawName) {
        String name = normalizeProjectName(rawName);
        UUID id = UUID.randomUUID();
        ObjectNode model = ModelOps.defaultModel(name);
        ((ObjectNode) model.path("meta")).put("id", id.toString());
        projects.insert(id, name, userId);
        models.replaceModel(id, model);
        projects.addMember(id, userId, ROLE_OWNER);
        audit.record(id, userId, "project.created", "name", name);
        return new ProjectSummary(id, name, userId, ROLE_OWNER, projects.updatedAt(id), 1);
    }

    public List<ProjectSummary> listProjects(UUID userId) {
        return projects.listForUser(userId);
    }

    public ProjectDetails getProject(UUID projectId, UUID userId) {
        ProjectRow project = requireProject(projectId);
        String role = requireRole(projectId, userId);
        List<MemberRow> members = projects.listMembers(projectId);
        ProjectSummary summary = new ProjectSummary(project.id(), project.name(), project.ownerId(), role,
                project.updatedAt(), members.size());
        return new ProjectDetails(summary, members);
    }

    public ModelSnapshot getModel(UUID projectId, UUID userId) {
        requireRole(projectId, userId);
        ProjectRow project = requireProject(projectId);
        JsonNode model = models.loadModel(projectId, project.name());
        return new ModelSnapshot(model, project.seq());
    }

    public EditorState getEditorState(UUID projectId, UUID userId) {
        requireRole(projectId, userId);
        return editorStates.find(userId, projectId)
                .map(row -> new EditorState(
                        row.viewId() == null ? null : row.viewId().toString(),
                        parseJsonObject(row.viewportsJson())))
                .orElseGet(() -> new EditorState(null, mapper.createObjectNode()));
    }

    public EditorState saveEditorState(UUID projectId, UUID userId, EditorStateUpdate request) {
        requireRole(projectId, userId);
        UUID viewId = null;
        if (request != null && request.viewId() != null && !request.viewId().isBlank()) {
            try {
                viewId = UUID.fromString(request.viewId());
            } catch (IllegalArgumentException e) {
                throw ApiException.badRequest("Некорректный идентификатор диаграммы");
            }
        }
        JsonNode viewports = request == null ? null : request.viewports();
        if (viewports == null || !viewports.isObject()) {
            viewports = mapper.createObjectNode();
        }
        editorStates.upsert(userId, projectId, viewId, viewports.toString());
        return new EditorState(viewId == null ? null : viewId.toString(), viewports);
    }

    private JsonNode parseJsonObject(String raw) {
        if (raw == null || raw.isBlank()) return mapper.createObjectNode();
        try {
            JsonNode node = mapper.readTree(raw);
            return node != null && node.isObject() ? node : mapper.createObjectNode();
        } catch (IOException e) {
            return mapper.createObjectNode();
        }
    }

    public byte[] exportModel(UUID projectId, UUID userId) {
        requireRole(projectId, userId);
        ProjectRow project = requireProject(projectId);
        ObjectNode model = models.loadModel(projectId, project.name());
        return ArchiMateXml.writeFile(ModelIds.toArchiIds(model));
    }

    public Map<String, Object> importModel(UUID projectId, UUID userId, byte[] data) {
        String role = requireRole(projectId, userId);
        if (!ROLE_OWNER.equals(role) && !ROLE_EDITOR.equals(role)) {
            throw ApiException.forbidden("Недостаточно прав для импорта модели");
        }
        ProjectRow project = requireProject(projectId);
        if (data == null || data.length == 0) {
            throw ApiException.badRequest("Файл пуст");
        }
        if (data.length > 12_000_000) {
            throw ApiException.badRequest("Файл слишком большой (максимум 12 МБ)");
        }
        ArchiMateXml.ParseResult parsed;
        try {
            parsed = ArchiMateXml.parseFile(data, project.name());
        } catch (IllegalArgumentException e) {
            throw ApiException.badRequest(e.getMessage());
        }
        ObjectNode model = ModelIds.toUuidIds(parsed.model());
        long seq = rooms.importModel(projectId, userId, model);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("seq", seq);
        result.put("elements", model.path("elements").size());
        result.put("relationships", model.path("relationships").size());
        result.put("views", model.path("views").size());
        result.put("images", model.path("images").size());
        result.put("warnings", parsed.warnings());
        audit.record(projectId, userId, "model.imported",
                "model", model.path("meta").path("name").asText(project.name()),
                "elements", model.path("elements").size(),
                "relationships", model.path("relationships").size(),
                "views", model.path("views").size());
        return result;
    }

    public void renameProject(UUID projectId, UUID userId, String rawName) {
        String role = requireRole(projectId, userId);
        if (!ROLE_OWNER.equals(role) && !ROLE_EDITOR.equals(role)) {
            throw ApiException.forbidden("Недостаточно прав для переименования проекта");
        }
        String name = normalizeProjectName(rawName);
        projects.updateName(projectId, name);
        rooms.broadcastProjectRenamed(projectId, name);
        audit.record(projectId, userId, "project.renamed", "name", name);
    }

    public void deleteProject(UUID projectId, UUID userId) {
        String role = requireRole(projectId, userId);
        if (!ROLE_OWNER.equals(role)) {
            throw ApiException.forbidden("Удалить проект может только владелец");
        }
        ProjectRow project = requireProject(projectId);
        audit.record(projectId, userId, "project.deleted", "name", project.name());
        rooms.closeProject(projectId);
        projects.delete(projectId);
    }

    public List<MemberRow> listMembers(UUID projectId, UUID userId) {
        requireRole(projectId, userId);
        return projects.listMembers(projectId);
    }

    public MemberRow addMember(UUID projectId, UUID actorId, String rawUsername, String rawRole) {
        requireOwner(projectId, actorId);
        String username = rawUsername == null ? "" : rawUsername.trim().toLowerCase();
        if (username.isEmpty()) {
            throw ApiException.badRequest("Укажите логин пользователя");
        }
        UserRow target = users.findByUsername(username)
                .orElseThrow(() -> ApiException.notFound("Пользователь @" + username + " не найден"));
        if (target.disabled()) {
            throw ApiException.badRequest("Пользователь отключён администратором");
        }
        String role = normalizeRole(rawRole);
        Optional<String> current = projects.findRole(projectId, target.id());
        if (current.isPresent() && ROLE_OWNER.equals(current.get())) {
            throw ApiException.conflict("Нельзя изменить роль владельца");
        }
        projects.addMember(projectId, target.id(), role);
        rooms.kickUser(projectId, target.id(), "Ваша роль в проекте изменена, переподключитесь");
        if (current.isPresent()) {
            audit.record(projectId, actorId, "member.role_changed",
                    "username", target.username(), "role", role, "previousRole", current.get());
        } else {
            audit.record(projectId, actorId, "member.added", "username", target.username(), "role", role);
        }
        return new MemberRow(target.id(), target.username(), target.displayName(), role);
    }

    public void removeMember(UUID projectId, UUID actorId, UUID targetUserId) {
        requireOwner(projectId, actorId);
        ProjectRow project = requireProject(projectId);
        if (project.ownerId().equals(targetUserId)) {
            throw ApiException.badRequest("Нельзя удалить владельца проекта");
        }
        int removed = projects.removeMember(projectId, targetUserId);
        if (removed == 0) {
            throw ApiException.notFound("Участник не найден");
        }
        rooms.updateAccess(projectId, targetUserId);
        String username = users.findById(targetUserId).map(UserRow::username).orElse(targetUserId.toString());
        audit.record(projectId, actorId, "member.removed", "username", username);
    }

    public InviteCreated createInvite(UUID projectId, UUID actorId, String rawRole, Integer expiresInDays) {
        requireOwner(projectId, actorId);
        String role = normalizeRole(rawRole);
        Instant expiresAt = null;
        if (expiresInDays != null) {
            if (expiresInDays < 1 || expiresInDays > 365) {
                throw ApiException.badRequest("Срок действия приглашения должен быть от 1 до 365 дней");
            }
            expiresAt = Instant.now().plus(expiresInDays, ChronoUnit.DAYS);
        }
        String token = UUID.randomUUID().toString().replace("-", "");
        invites.insert(token, projectId, role, actorId, expiresAt);
        audit.record(projectId, actorId, "invite.created", "role", role,
                "expiresAt", expiresAt == null ? null : expiresAt.toString());
        return new InviteCreated(token, projectId, role, expiresAt);
    }

    public List<InviteRow> listInvites(UUID projectId, UUID actorId) {
        requireOwner(projectId, actorId);
        return invites.listByProject(projectId);
    }

    public void revokeInvite(UUID projectId, UUID actorId, String token) {
        requireOwner(projectId, actorId);
        if (token == null || token.isBlank() || invites.deleteByToken(projectId, token) == 0) {
            throw ApiException.notFound("Приглашение не найдено");
        }
        audit.record(projectId, actorId, "invite.revoked");
    }

    public AcceptedInvite acceptInvite(String token, UUID userId) {
        if (token == null || token.isBlank()) {
            throw ApiException.badRequest("Некорректная ссылка-приглашение");
        }
        InviteRow invite = invites.findByToken(token)
                .orElseThrow(() -> ApiException.notFound("Приглашение не найдено или уже отозвано"));
        if (invite.expiresAt() != null && invite.expiresAt().isBefore(Instant.now())) {
            invites.deleteAny(token);
            throw new ApiException(org.springframework.http.HttpStatus.GONE, "Срок действия приглашения истёк");
        }
        ProjectRow project = requireProject(invite.projectId());
        String role = projects.findRole(project.id(), userId).orElse(null);
        if (role == null) {
            projects.addMember(project.id(), userId, invite.role());
            invites.incrementUsed(token);
            audit.record(project.id(), userId, "invite.accepted", "role", invite.role());
            role = invite.role();
        }
        return new AcceptedInvite(project.id(), project.name(), role);
    }

    public List<AuditService.AuditEntry> listAudit(UUID projectId, UUID actorId, int limit) {
        requireOwner(projectId, actorId);
        return audit.listProject(projectId, limit);
    }

    public Map<String, Object> compactHistory(UUID projectId, UUID actorId, int keep) {
        requireOwner(projectId, actorId);
        int safeKeep = Math.max(1, Math.min(100_000, keep));
        int removed = ops.pruneProject(projectId, safeKeep);
        int remaining = ops.countByProject(projectId);
        audit.record(projectId, actorId, "history.compacted", "removed", removed, "remaining", remaining);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("removed", removed);
        result.put("remaining", remaining);
        return result;
    }

    public List<UserRepository.UserRow> searchUsers(String query, UUID currentUserId) {
        String q = query == null ? "" : query.trim().toLowerCase();
        if (q.length() < 1) {
            return List.of();
        }
        return users.searchByUsername(q, 10);
    }

    // ------------------------------------------------------------------ Confluence/iframe embeds

    public Map<String, Object> getEmbedSettings(UUID projectId, UUID actorId) {
        requireOwner(projectId, actorId);
        Map<String, Object> result = new LinkedHashMap<>();
        embedTokens.findByProject(projectId).ifPresent(row -> result.put("token", row.token()));
        return result;
    }

    @Transactional
    public Map<String, Object> rotateEmbedToken(UUID projectId, UUID actorId) {
        requireOwner(projectId, actorId);
        String token = UUID.randomUUID().toString().replace("-", "");
        embedTokens.upsert(projectId, token, actorId);
        audit.record(projectId, actorId, "embed.token.rotated");
        return Map.of("token", token);
    }

    @Transactional
    public void revokeEmbedToken(UUID projectId, UUID actorId) {
        requireOwner(projectId, actorId);
        if (embedTokens.deleteByProject(projectId) > 0) {
            audit.record(projectId, actorId, "embed.token.revoked");
        }
    }

    /** Public read-only snapshot addressed by an unguessable embed token. */
    public EmbedSnapshot getEmbedSnapshot(String token) {
        if (token == null || token.isBlank()) {
            throw ApiException.notFound("Встроенное представление не найдено");
        }
        EmbedRepository.EmbedTokenRow row = embedTokens.findByToken(token)
                .orElseThrow(() -> ApiException.notFound("Встроенное представление не найдено или отключено"));
        ProjectRow project = requireProject(row.projectId());
        JsonNode model = models.loadModel(project.id(), project.name());
        return new EmbedSnapshot(project.id(), project.name(), model, project.seq());
    }

    /** Returns the caller's role in the project or throws 403/404. */
    public String requireRole(UUID projectId, UUID userId) {
        requireProject(projectId);
        return projects.findRole(projectId, userId)
                .orElseThrow(() -> ApiException.forbidden("Нет доступа к проекту"));
    }

    public String requireOwner(UUID projectId, UUID userId) {
        String role = requireRole(projectId, userId);
        if (!ROLE_OWNER.equals(role)) {
            throw ApiException.forbidden("Действие доступно только владельцу проекта");
        }
        return role;
    }

    public ProjectRow requireProject(UUID projectId) {
        return projects.findById(projectId)
                .orElseThrow(() -> ApiException.notFound("Проект не найден"));
    }

    private static String normalizeRole(String rawRole) {
        String role = rawRole == null ? ROLE_EDITOR : rawRole.trim().toUpperCase();
        if (!ROLE_EDITOR.equals(role) && !ROLE_VIEWER.equals(role)) {
            throw ApiException.badRequest("Роль должна быть EDITOR или VIEWER");
        }
        return role;
    }

    private static String normalizeProjectName(String rawName) {
        String name = rawName == null ? "" : rawName.trim();
        if (name.isEmpty()) {
            throw ApiException.badRequest("Укажите название проекта");
        }
        if (name.length() > 200) {
            throw ApiException.badRequest("Слишком длинное название проекта");
        }
        return name;
    }
}
