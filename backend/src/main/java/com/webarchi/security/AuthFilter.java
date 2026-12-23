package com.webarchi.security;

import com.webarchi.repo.UserRepository;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 10)
public class AuthFilter extends OncePerRequestFilter {

    public static final String ATTR_USER_ID = "webarchi.userId";

    private final TokenService tokenService;
    private final UserRepository users;

    public AuthFilter(TokenService tokenService, UserRepository users) {
        this.tokenService = tokenService;
        this.users = users;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI();
        if (!path.startsWith("/api/")) {
            return true;
        }
        return path.equals("/api/auth/login")
                || path.equals("/api/auth/register")
                || path.equals("/api/auth/config")
                || path.equals("/api/auth/setup")
                || path.startsWith("/api/embed/");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        UUID userId = null;
        String header = request.getHeader("Authorization");
        if (header != null && header.startsWith("Bearer ")) {
            TokenService.ParsedToken parsed = tokenService.parse(header.substring(7).trim());
            if (parsed != null) {
                Integer currentVersion = users.getTokenVersion(parsed.userId());
                if (currentVersion != null && currentVersion == parsed.version()) {
                    userId = parsed.userId();
                }
            }
        }
        if (userId == null) {
            response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
            response.setContentType("application/json;charset=UTF-8");
            response.getOutputStream().write("{\"error\":\"Требуется авторизация\"}".getBytes(StandardCharsets.UTF_8));
            return;
        }
        request.setAttribute(ATTR_USER_ID, userId);
        chain.doFilter(request, response);
    }
}
