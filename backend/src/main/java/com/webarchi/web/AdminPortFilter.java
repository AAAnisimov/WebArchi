package com.webarchi.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;

/**
 * Keeps administrative routes off the public application port. The admin port
 * (default 8081) is intended for loopback/SSH-tunnel access only.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 6)
public class AdminPortFilter extends OncePerRequestFilter {

    public static final String ATTR_ADMIN_PORT_REQUEST = "webarchi.adminPortRequest";

    private final int adminPort;

    public AdminPortFilter(@Value("${app.admin-port:8081}") int adminPort) {
        this.adminPort = adminPort;
    }

    public static boolean isAdminPortRequest(HttpServletRequest request) {
        return Boolean.TRUE.equals(request.getAttribute(ATTR_ADMIN_PORT_REQUEST));
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        // Collapse duplicate slashes so /api//admin/... cannot bypass the public-port block.
        String path = request.getRequestURI().replaceAll("/{2,}", "/");
        boolean adminRequest = adminPort > 0 && request.getLocalPort() == adminPort;
        if (adminRequest) {
            request.setAttribute(ATTR_ADMIN_PORT_REQUEST, Boolean.TRUE);
            // On the admin port root we always open the admin panel (or first-run setup).
            if (path.equals("/")) {
                response.sendRedirect("/admin");
                return;
            }
            chain.doFilter(request, response);
            return;
        }
        // Main/public port must not expose administrative UI, admin API or first-run setup.
        boolean blockedAdminPath = path.equals("/admin")
                || path.startsWith("/admin/")
                || path.startsWith("/api/admin/")
                || path.equals("/api/admin")
                || path.equals("/api/auth/setup");
        if (blockedAdminPath) {
            response.setStatus(HttpServletResponse.SC_NOT_FOUND);
            response.setContentType("application/json;charset=UTF-8");
            response.getOutputStream().write("{\"error\":\"Ресурс не найден\"}".getBytes(StandardCharsets.UTF_8));
            return;
        }
        chain.doFilter(request, response);
    }
}
