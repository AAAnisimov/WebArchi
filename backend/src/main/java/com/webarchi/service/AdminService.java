package com.webarchi.service;

import com.webarchi.repo.UserRepository;
import com.webarchi.repo.UserRepository.UserRow;
import com.webarchi.security.PasswordHasher;
import com.webarchi.security.UserRules;
import com.webarchi.web.ApiException;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

@Service
public class AdminService {

    public record AdminUser(UUID id, String username, String displayName, boolean isAdmin,
                            boolean disabled, Instant createdAt) {
        static AdminUser of(UserRow row) {
            return new AdminUser(row.id(), row.username(), row.displayName(), row.isAdmin(),
                    row.disabled(), row.createdAt());
        }
    }

    private final UserRepository users;
    private final AuditService audit;
    private final RoomManager rooms;

    public AdminService(UserRepository users, AuditService audit, RoomManager rooms) {
        this.users = users;
        this.audit = audit;
        this.rooms = rooms;
    }

    public List<AdminUser> listUsers(UUID actorId) {
        requireAdmin(actorId);
        return users.listAll().stream().map(AdminUser::of).toList();
    }

    public AdminUser createUser(UUID actorId, String rawUsername, String rawPassword,
                                String rawDisplayName, boolean isAdmin) {
        requireAdmin(actorId);
        String username = UserRules.normalizeUsername(rawUsername);
        UserRules.validatePassword(rawPassword);
        String displayName = UserRules.normalizeDisplayName(rawDisplayName, username);
        if (users.findByUsername(username).isPresent()) {
            throw ApiException.conflict("Пользователь с таким логином уже существует");
        }
        UserRow user = new UserRow(UUID.randomUUID(), username, displayName,
                PasswordHasher.hash(rawPassword), Instant.now(), isAdmin, false);
        try {
            users.insert(user);
        } catch (org.springframework.dao.DuplicateKeyException e) {
            throw ApiException.conflict("Пользователь с таким логином уже существует");
        }
        audit.record(null, actorId, "admin.user.created", "username", username, "isAdmin", isAdmin);
        return AdminUser.of(user);
    }

    public AdminUser updateUser(UUID actorId, UUID targetId, String rawDisplayName,
                                Boolean rawIsAdmin, Boolean rawDisabled, String rawNewPassword) {
        UserRow actor = requireAdmin(actorId);
        UserRow target = users.findById(targetId)
                .orElseThrow(() -> ApiException.notFound("Пользователь не найден"));
        boolean newAdmin = rawIsAdmin == null ? target.isAdmin() : rawIsAdmin;
        boolean newDisabled = rawDisabled == null ? target.disabled() : rawDisabled;
        String newDisplayName = rawDisplayName == null
                ? target.displayName()
                : UserRules.normalizeDisplayName(rawDisplayName, target.username());

        if (actor.id().equals(target.id()) && (!newAdmin || newDisabled)) {
            throw ApiException.badRequest("Нельзя понизить или отключить собственную учётную запись");
        }
        boolean losesAdmin = target.isAdmin() && !target.disabled() && (!newAdmin || newDisabled);
        if (losesAdmin && users.countActiveAdmins() <= 1) {
            throw ApiException.badRequest("Нельзя отключить или понизить последнего администратора");
        }

        boolean passwordChanged = false;
        if (rawNewPassword != null && !rawNewPassword.isBlank()) {
            UserRules.validatePassword(rawNewPassword);
            users.updatePassword(targetId, PasswordHasher.hash(rawNewPassword));
            passwordChanged = true;
        }
        if (!newDisplayName.equals(target.displayName())) {
            users.updateDisplayName(targetId, newDisplayName);
        }
        if (newAdmin != target.isAdmin()) {
            users.updateAdmin(targetId, newAdmin);
        }
        if (newDisabled != target.disabled()) {
            users.setDisabled(targetId, newDisabled);
            if (newDisabled) {
                rooms.disconnectUser(targetId, "Учётная запись отключена администратором");
            }
        }
        if (passwordChanged) {
            rooms.disconnectUser(targetId, "Пароль изменён администратором — требуется переподключение");
        }

        if (!newDisplayName.equals(target.displayName()) || newAdmin != target.isAdmin()
                || newDisabled != target.disabled() || passwordChanged) {
            audit.record(null, actorId, "admin.user.updated",
                    "username", target.username(),
                    "isAdmin", newAdmin,
                    "disabled", newDisabled,
                    "passwordReset", passwordChanged);
        }
        return AdminUser.of(users.findById(targetId).orElseThrow(
                () -> ApiException.notFound("Пользователь не найден")));
    }

    public void deleteUser(UUID actorId, UUID targetId) {
        UserRow actor = requireAdmin(actorId);
        if (actor.id().equals(targetId)) {
            throw ApiException.badRequest("Нельзя удалить собственную учётную запись");
        }
        UserRow target = users.findById(targetId)
                .orElseThrow(() -> ApiException.notFound("Пользователь не найден"));
        if (target.isAdmin() && !target.disabled() && users.countActiveAdmins() <= 1) {
            throw ApiException.badRequest("Нельзя удалить последнего администратора");
        }
        if (users.countOwnedProjects(targetId) > 0) {
            throw ApiException.badRequest("Пользователь владеет проектами: удаление невозможно, отключите учётную запись");
        }
        users.delete(targetId);
        rooms.disconnectUser(targetId, "Учётная запись удалена администратором");
        audit.record(null, actorId, "admin.user.deleted", "username", target.username());
    }

    private UserRow requireAdmin(UUID actorId) {
        UserRow actor = users.findById(actorId)
                .orElseThrow(() -> ApiException.unauthorized("Пользователь не найден"));
        if (actor.disabled() || !actor.isAdmin()) {
            throw ApiException.forbidden("Действие доступно только администратору");
        }
        return actor;
    }
}
