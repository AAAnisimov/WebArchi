package com.webarchi.service;

import com.webarchi.repo.UserRepository;
import com.webarchi.repo.UserRepository.UserRow;
import com.webarchi.security.PasswordHasher;
import com.webarchi.security.UserRules;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

/**
 * Creates the first administrator from APP_ADMIN_USERNAME / APP_ADMIN_PASSWORD.
 * On an existing installation migration V9 promotes the oldest user if no admin exists;
 * the environment bootstrap is intended for fresh installations and for explicitly
 * designating a known admin account.
 */
@Component
public class AdminBootstrap implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(AdminBootstrap.class);

    private final UserRepository users;
    private final String username;
    private final String password;
    private final String displayName;

    public AdminBootstrap(UserRepository users,
                          @Value("${app.admin-bootstrap.username:}") String username,
                          @Value("${app.admin-bootstrap.password:}") String password,
                          @Value("${app.admin-bootstrap.display-name:Администратор}") String displayName) {
        this.users = users;
        this.username = username;
        this.password = password;
        this.displayName = displayName;
    }

    @Override
    public void run(ApplicationArguments args) {
        if (username == null || username.isBlank() || password == null || password.isBlank()) {
            if (users.countActiveAdmins() == 0) {
                log.warn("No active administrator account. Open the admin port (/admin) to create the first "
                        + "superuser, or set APP_ADMIN_USERNAME and APP_ADMIN_PASSWORD before exposing the application.");
            }
            return;
        }
        try {
            String normalizedUsername = UserRules.normalizeUsername(username);
            String normalizedDisplayName = UserRules.normalizeDisplayName(displayName, normalizedUsername);
            Optional<UserRow> existing = users.findByUsername(normalizedUsername);
            if (existing.isPresent()) {
                UserRow user = existing.get();
                boolean changed = false;
                if (!user.isAdmin()) {
                    users.updateAdmin(user.id(), true);
                    changed = true;
                }
                if (user.disabled()) {
                    users.setDisabled(user.id(), false);
                    changed = true;
                }
                if (changed) {
                    log.info("Bootstrap administrator promoted: {}", normalizedUsername);
                }
                return;
            }
            UserRules.validatePassword(password);
            UserRow user = new UserRow(UUID.randomUUID(), normalizedUsername, normalizedDisplayName,
                    PasswordHasher.hash(password), Instant.now(), true, false);
            users.insert(user);
            log.info("Bootstrap administrator created: {}", normalizedUsername);
        } catch (RuntimeException e) {
            log.error("Failed to create bootstrap administrator: {}", e.getMessage());
        }
    }
}
