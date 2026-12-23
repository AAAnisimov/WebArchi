package com.webarchi.security;

import com.webarchi.web.ApiException;

import java.util.regex.Pattern;

/** Shared validation rules for usernames, display names and passwords. */
public final class UserRules {

    private static final Pattern USERNAME_PATTERN = Pattern.compile("^[a-z0-9_.-]{3,32}$");

    private UserRules() {
    }

    public static String normalizeUsername(String raw) {
        String username = raw == null ? "" : raw.trim().toLowerCase();
        if (!USERNAME_PATTERN.matcher(username).matches()) {
            throw ApiException.badRequest("Логин: 3-32 символа, латиница, цифры, . _ -");
        }
        return username;
    }

    public static String normalizeDisplayName(String raw, String username) {
        String displayName = raw == null || raw.isBlank() ? username : raw.trim();
        if (displayName.length() > 128) {
            throw ApiException.badRequest("Слишком длинное имя");
        }
        return displayName;
    }

    public static void validatePassword(String password) {
        if (password == null || password.length() < 8) {
            throw ApiException.badRequest("Пароль должен быть не короче 8 символов");
        }
        if (password.length() > 200) {
            throw ApiException.badRequest("Слишком длинный пароль");
        }
    }
}
