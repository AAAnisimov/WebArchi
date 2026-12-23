package com.webarchi.web;

import com.webarchi.security.AuthFilter;
import com.webarchi.service.AdminService;
import com.webarchi.service.AdminService.AdminUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/admin")
public class AdminController {

    public record CreateUserRequest(
            @NotBlank(message = "Укажите логин") String username,
            @NotBlank(message = "Укажите пароль") String password,
            String displayName,
            Boolean isAdmin) {
    }

    public record UpdateUserRequest(
            @Size(max = 128) String displayName,
            Boolean isAdmin,
            Boolean disabled,
            String newPassword) {
    }

    private final AdminService admin;

    public AdminController(AdminService admin) {
        this.admin = admin;
    }

    @GetMapping("/users")
    public List<AdminUser> users(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId) {
        return admin.listUsers(userId);
    }

    @PostMapping("/users")
    public AdminUser create(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                            @Valid @RequestBody CreateUserRequest request) {
        return admin.createUser(userId, request.username(), request.password(), request.displayName(),
                Boolean.TRUE.equals(request.isAdmin()));
    }

    @PatchMapping("/users/{id}")
    public AdminUser update(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                            @PathVariable UUID id,
                            @RequestBody UpdateUserRequest request) {
        return admin.updateUser(userId, id, request.displayName(), request.isAdmin(),
                request.disabled(), request.newPassword());
    }

    @DeleteMapping("/users/{id}")
    public ResponseEntity<Void> delete(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                       @PathVariable UUID id) {
        admin.deleteUser(userId, id);
        return ResponseEntity.noContent().build();
    }
}
