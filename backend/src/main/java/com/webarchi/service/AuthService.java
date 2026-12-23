package com.webarchi.service;

import com.webarchi.repo.UserRepository;
import com.webarchi.repo.UserRepository.UserRow;
import com.webarchi.security.LoginRateLimiter;
import com.webarchi.security.PasswordHasher;
import com.webarchi.security.UserRules;
import com.webarchi.security.TokenService;
import com.webarchi.web.ApiException;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

@Service
public class AuthService {

    public record AuthResult(String token, UserRow user) {
    }

    private final UserRepository users;
    private final TokenService tokens;
    private final LoginRateLimiter rateLimiter;
    private final AuditService audit;
    private final RoomManager rooms;
    private final boolean allowSelfRegistration;

    public AuthService(UserRepository users, TokenService tokens, LoginRateLimiter rateLimiter,
                       AuditService audit, RoomManager rooms,
                       @org.springframework.beans.factory.annotation.Value("${app.allow-self-registration:false}")
                       boolean allowSelfRegistration) {
        this.users = users;
        this.tokens = tokens;
        this.rateLimiter = rateLimiter;
        this.audit = audit;
        this.rooms = rooms;
        this.allowSelfRegistration = allowSelfRegistration;
    }

    public boolean isRegistrationEnabled() {
        return allowSelfRegistration;
    }

    public boolean isSetupRequired() {
        return users.countAll() == 0;
    }

    /**
     * Creates the first superuser from the admin-port setup form. Only possible when
     * there are no users at all; the admin-port filter ensures the endpoint is not
     * reachable on the public port.
     */
    public synchronized AuthResult setupFirstAdmin(String rawUsername, String password, String rawDisplayName) {
        if (users.countAll() > 0) {
            throw ApiException.conflict("Начальная настройка уже выполнена — войдите под существующим администратором");
        }
        String username = UserRules.normalizeUsername(rawUsername);
        UserRules.validatePassword(password);
        String displayName = UserRules.normalizeDisplayName(rawDisplayName, username);
        UserRow user = new UserRow(UUID.randomUUID(), username, displayName, PasswordHasher.hash(password),
                Instant.now(), true, false);
        try {
            users.insert(user);
        } catch (org.springframework.dao.DuplicateKeyException e) {
            throw ApiException.conflict("Пользователь с таким логином уже существует");
        }
        audit.record(null, user.id(), "admin.setup", "username", username);
        return new AuthResult(tokens.createToken(user.id(), username, 0), user);
    }

    public AuthResult register(String rawUsername, String password, String rawDisplayName) {
        if (!allowSelfRegistration) {
            throw ApiException.forbidden("Самостоятельная регистрация отключена. Учётные записи создаёт администратор");
        }
        String username = UserRules.normalizeUsername(rawUsername);
        UserRules.validatePassword(password);
        String displayName = UserRules.normalizeDisplayName(rawDisplayName, username);
        if (users.findByUsername(username).isPresent()) {
            throw ApiException.conflict("Пользователь с таким логином уже существует");
        }
        UserRow user = new UserRow(UUID.randomUUID(), username, displayName, PasswordHasher.hash(password),
                Instant.now(), false, false);
        try {
            users.insert(user);
        } catch (org.springframework.dao.DuplicateKeyException e) {
            throw ApiException.conflict("Пользователь с таким логином уже существует");
        }
        return new AuthResult(tokens.createToken(user.id(), username, 0), user);
    }

    public AuthResult login(String rawUsername, String password) {
        String username = rawUsername == null ? "" : rawUsername.trim().toLowerCase();
        if (rateLimiter.isBlocked(username)) {
            throw ApiException.tooManyRequests("Слишком много неудачных попыток входа. Попробуйте через несколько минут");
        }
        Optional<UserRow> found = users.findByUsername(username);
        if (found.isEmpty() || !PasswordHasher.verify(password, found.get().passwordHash())) {
            rateLimiter.recordFailure(username);
            throw ApiException.unauthorized("Неверный логин или пароль");
        }
        rateLimiter.reset(username);
        UserRow user = found.get();
        if (user.disabled()) {
            throw ApiException.unauthorized("Учётная запись отключена администратором");
        }
        int version = users.getTokenVersion(user.id()) == null ? 0 : users.getTokenVersion(user.id());
        return new AuthResult(tokens.createToken(user.id(), username, version), user);
    }

    public AuthResult changePassword(UUID userId, String currentPassword, String newPassword) {
        UserRow user = requireUser(userId);
        if (!PasswordHasher.verify(currentPassword, user.passwordHash())) {
            throw ApiException.unauthorized("Текущий пароль указан неверно");
        }
        UserRules.validatePassword(newPassword);
        if (newPassword.equals(currentPassword)) {
            throw ApiException.badRequest("Новый пароль должен отличаться от текущего");
        }
        users.updatePassword(userId, PasswordHasher.hash(newPassword));
        audit.record(null, userId, "auth.password_changed");
        rooms.disconnectUser(userId, "Пароль изменён — требуется переподключение");
        int version = users.getTokenVersion(userId) == null ? 0 : users.getTokenVersion(userId);
        return new AuthResult(tokens.createToken(userId, user.username(), version), user);
    }

    public UserRow requireUser(UUID userId) {
        UserRow user = users.findById(userId)
                .orElseThrow(() -> ApiException.unauthorized("Пользователь не найден"));
        if (user.disabled()) {
            throw ApiException.unauthorized("Учётная запись отключена администратором");
        }
        return user;
    }
}
