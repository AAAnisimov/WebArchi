package com.webarchi.service;

import com.webarchi.repo.UserRepository;
import com.webarchi.repo.UserRepository.UserRow;
import com.webarchi.security.LoginRateLimiter;
import com.webarchi.security.PasswordHasher;
import com.webarchi.security.TokenService;
import com.webarchi.web.ApiException;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;

@Service
public class AuthService {

    private static final Pattern USERNAME_PATTERN = Pattern.compile("^[a-z0-9_.-]{3,32}$");

    public record AuthResult(String token, UserRow user) {
    }

    private final UserRepository users;
    private final TokenService tokens;
    private final LoginRateLimiter rateLimiter;
    private final AuditService audit;
    private final RoomManager rooms;

    public AuthService(UserRepository users, TokenService tokens, LoginRateLimiter rateLimiter,
                       AuditService audit, RoomManager rooms) {
        this.users = users;
        this.tokens = tokens;
        this.rateLimiter = rateLimiter;
        this.audit = audit;
        this.rooms = rooms;
    }

    public AuthResult register(String rawUsername, String password, String rawDisplayName) {
        String username = normalizeUsername(rawUsername);
        validatePassword(password);
        String displayName = rawDisplayName == null || rawDisplayName.isBlank()
                ? username : rawDisplayName.trim();
        if (displayName.length() > 128) {
            throw ApiException.badRequest("Слишком длинное имя");
        }
        if (users.findByUsername(username).isPresent()) {
            throw ApiException.conflict("Пользователь с таким логином уже существует");
        }
        UserRow user = new UserRow(UUID.randomUUID(), username, displayName, PasswordHasher.hash(password), Instant.now());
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
        int version = users.getTokenVersion(user.id()) == null ? 0 : users.getTokenVersion(user.id());
        return new AuthResult(tokens.createToken(user.id(), username, version), user);
    }

    public AuthResult changePassword(UUID userId, String currentPassword, String newPassword) {
        UserRow user = requireUser(userId);
        if (!PasswordHasher.verify(currentPassword, user.passwordHash())) {
            throw ApiException.badRequest("Текущий пароль указан неверно");
        }
        validatePassword(newPassword);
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
        return users.findById(userId)
                .orElseThrow(() -> ApiException.unauthorized("Пользователь не найден"));
    }

    private static String normalizeUsername(String raw) {
        String username = raw == null ? "" : raw.trim().toLowerCase();
        if (!USERNAME_PATTERN.matcher(username).matches()) {
            throw ApiException.badRequest("Логин: 3-32 символа, латиница, цифры, . _ -");
        }
        return username;
    }

    private static void validatePassword(String password) {
        if (password == null || password.length() < 6) {
            throw ApiException.badRequest("Пароль должен быть не короче 6 символов");
        }
        if (password.length() > 200) {
            throw ApiException.badRequest("Слишком длинный пароль");
        }
    }
}
