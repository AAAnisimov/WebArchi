package com.webarchi.web;

import com.webarchi.security.AuthFilter;
import com.webarchi.security.TokenService;
import com.webarchi.repo.UserRepository;
import com.webarchi.repo.UserRepository.UserRow;
import com.webarchi.service.AuthService;
import com.webarchi.service.AuthService.AuthResult;
import jakarta.validation.Valid;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.constraints.NotBlank;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    public record RegisterRequest(@NotBlank(message = "Укажите логин") String username,
                                  @NotBlank(message = "Укажите пароль") String password,
                                  String displayName) {
    }

    public record LoginRequest(@NotBlank(message = "Укажите логин") String username,
                               @NotBlank(message = "Укажите пароль") String password) {
    }

    public record UserDto(String id, String username, String displayName, boolean isAdmin) {
    }

    public record AuthResponse(String token, UserDto user) {
    }

    public record AuthConfig(boolean registrationEnabled, boolean setupRequired) {
    }

    public record ChangePasswordRequest(String currentPassword, String newPassword) {
    }

    private final AuthService auth;
    private final UserRepository users;
    private final TokenService tokens;

    public AuthController(AuthService auth, UserRepository users, TokenService tokens) {
        this.auth = auth;
        this.users = users;
        this.tokens = tokens;
    }

    @GetMapping("/config")
    public AuthConfig config(HttpServletRequest request) {
        return new AuthConfig(
                auth.isRegistrationEnabled(),
                AdminPortFilter.isAdminPortRequest(request) && auth.isSetupRequired());
    }

    @PostMapping("/setup")
    public AuthResponse setup(HttpServletRequest httpRequest, @Valid @RequestBody RegisterRequest request) {
        if (!AdminPortFilter.isAdminPortRequest(httpRequest)) {
            throw ApiException.notFound("Ресурс не найден");
        }
        return toResponse(auth.setupFirstAdmin(request.username(), request.password(), request.displayName()));
    }

    @PostMapping("/register")
    public AuthResponse register(@Valid @RequestBody RegisterRequest request) {
        return toResponse(auth.register(request.username(), request.password(), request.displayName()));
    }

    @PostMapping("/login")
    public AuthResponse login(@Valid @RequestBody LoginRequest request) {
        return toResponse(auth.login(request.username(), request.password()));
    }

    @GetMapping("/me")
    public UserDto me(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId) {
        return toDto(auth.requireUser(userId));
    }

    @PutMapping("/password")
    public AuthResponse changePassword(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                       @RequestBody ChangePasswordRequest request) {
        return toResponse(auth.changePassword(userId,
                request.currentPassword() == null ? "" : request.currentPassword(),
                request.newPassword() == null ? "" : request.newPassword()));
    }

    private AuthResponse toResponse(AuthResult result) {
        return new AuthResponse(result.token(), toDto(result.user()));
    }

    private UserDto toDto(UserRow user) {
        return new UserDto(user.id().toString(), user.username(), user.displayName(), user.isAdmin());
    }
}
