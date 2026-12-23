package com.webarchi.web;

import com.webarchi.repo.InviteRepository.InviteRow;
import com.webarchi.repo.ProjectRepository.MemberRow;
import com.webarchi.repo.ProjectRepository.ProjectSummary;
import com.webarchi.security.AuthFilter;
import com.webarchi.service.AuditService.AuditEntry;
import com.webarchi.service.ProjectService;
import com.webarchi.service.ProjectService.InviteCreated;
import com.webarchi.service.ProjectService.ModelSnapshot;
import com.webarchi.service.ProjectService.ProjectDetails;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/projects")
public class ProjectController {

    public record CreateRequest(@NotBlank(message = "Укажите название проекта") @Size(max = 200) String name) {
    }

    public record RenameRequest(@NotBlank(message = "Укажите название проекта") @Size(max = 200) String name) {
    }

    public record AddMemberRequest(@NotBlank(message = "Укажите логин") String username, String role) {
    }

    public record CreateInviteRequest(String role, Integer expiresInDays) {
    }

    public record CompactRequest(Integer keep) {
    }

    private final ProjectService projects;

    public ProjectController(ProjectService projects) {
        this.projects = projects;
    }

    @GetMapping
    public List<ProjectSummary> list(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId) {
        return projects.listProjects(userId);
    }

    @PostMapping
    public ProjectSummary create(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                 @Valid @RequestBody CreateRequest request) {
        return projects.createProject(userId, request.name());
    }

    @GetMapping("/{id}")
    public ProjectDetails get(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                              @PathVariable UUID id) {
        return projects.getProject(id, userId);
    }

    @GetMapping("/{id}/model")
    public ModelSnapshot model(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                               @PathVariable UUID id) {
        return projects.getModel(id, userId);
    }

    @GetMapping("/{id}/editor-state")
    public ProjectService.EditorState editorState(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                                  @PathVariable UUID id) {
        return projects.getEditorState(id, userId);
    }

    @PutMapping("/{id}/editor-state")
    public ProjectService.EditorState saveEditorState(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                                       @PathVariable UUID id,
                                                       @RequestBody ProjectService.EditorStateUpdate request) {
        return projects.saveEditorState(id, userId, request);
    }

    @GetMapping("/{id}/export")
    public ResponseEntity<byte[]> export(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                         @PathVariable UUID id) {
        ProjectDetails details = projects.getProject(id, userId);
        byte[] xml = projects.exportModel(id, userId);
        String filename = sanitizeFilename(details.project().name()) + ".archimate";
        HttpHeaders headers = new HttpHeaders();
        boolean zipped = xml.length > 1 && xml[0] == 'P' && xml[1] == 'K';
        headers.setContentType(zipped
                ? new MediaType("application", "zip")
                : new MediaType("application", "xml", StandardCharsets.UTF_8));
        headers.setContentDisposition(ContentDisposition.attachment()
                .filename(filename, StandardCharsets.UTF_8)
                .build());
        return ResponseEntity.ok().headers(headers).body(xml);
    }

    @PostMapping("/{id}/import")
    public Map<String, Object> importModel(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                           @PathVariable UUID id,
                                           @RequestBody byte[] data) {
        return projects.importModel(id, userId, data);
    }

    private static String sanitizeFilename(String name) {
        String cleaned = name == null ? "model" : name.strip();
        cleaned = cleaned.replaceAll("[\\\\/:*?\"<>|\\r\\n]", "_");
        if (cleaned.isEmpty()) {
            cleaned = "model";
        }
        return cleaned.length() > 120 ? cleaned.substring(0, 120) : cleaned;
    }

    @PatchMapping("/{id}")
    public Map<String, Object> rename(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                      @PathVariable UUID id,
                                      @Valid @RequestBody RenameRequest request) {
        projects.renameProject(id, userId, request.name());
        return Map.of("ok", true);
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                       @PathVariable UUID id) {
        projects.deleteProject(id, userId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/{id}/members")
    public List<MemberRow> members(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                   @PathVariable UUID id) {
        return projects.listMembers(id, userId);
    }

    @PostMapping("/{id}/members")
    public MemberRow addMember(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                               @PathVariable UUID id,
                               @Valid @RequestBody AddMemberRequest request) {
        return projects.addMember(id, userId, request.username(), request.role());
    }

    @DeleteMapping("/{id}/members/{memberId}")
    public ResponseEntity<Void> removeMember(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                             @PathVariable UUID id,
                                             @PathVariable UUID memberId) {
        projects.removeMember(id, userId, memberId);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{id}/compact")
    public Map<String, Object> compact(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                       @PathVariable UUID id,
                                       @RequestBody(required = false) CompactRequest request) {
        int keep = request == null || request.keep() == null ? 1000 : request.keep();
        return projects.compactHistory(id, userId, keep);
    }

    @GetMapping("/{id}/audit")
    public List<AuditEntry> audit(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                  @PathVariable UUID id,
                                  @RequestParam(defaultValue = "100") int limit) {
        return projects.listAudit(id, userId, limit);
    }

    @GetMapping("/{id}/embed")
    public Map<String, Object> embedSettings(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                            @PathVariable UUID id) {
        return projects.getEmbedSettings(id, userId);
    }

    @PostMapping("/{id}/embed")
    public Map<String, Object> rotateEmbed(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                           @PathVariable UUID id) {
        return projects.rotateEmbedToken(id, userId);
    }

    @DeleteMapping("/{id}/embed")
    public ResponseEntity<Void> revokeEmbed(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                            @PathVariable UUID id) {
        projects.revokeEmbedToken(id, userId);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{id}/invites")
    public InviteCreated createInvite(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                      @PathVariable UUID id,
                                      @RequestBody(required = false) CreateInviteRequest request) {
        String role = request == null ? null : request.role();
        Integer expiresInDays = request == null ? null : request.expiresInDays();
        return projects.createInvite(id, userId, role, expiresInDays);
    }

    @GetMapping("/{id}/invites")
    public List<InviteRow> listInvites(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                       @PathVariable UUID id) {
        return projects.listInvites(id, userId);
    }

    @DeleteMapping("/{id}/invites/{token}")
    public ResponseEntity<Void> revokeInvite(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                             @PathVariable UUID id,
                                             @PathVariable String token) {
        projects.revokeInvite(id, userId, token);
        return ResponseEntity.noContent().build();
    }

}
