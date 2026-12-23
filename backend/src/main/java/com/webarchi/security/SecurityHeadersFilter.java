package com.webarchi.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;

/**
 * Baseline security headers. The normal application must not be framed; only the
 * dedicated read-only /embed/{token} page is allowed to be embedded in Confluence.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 5)
public class SecurityHeadersFilter extends OncePerRequestFilter {

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Referrer-Policy", "no-referrer");
        response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
        // HSTS is honored by browsers only over HTTPS; safe to set on all responses.
        response.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
        String path = request.getRequestURI();
        boolean embed = path.startsWith("/embed/") || path.startsWith("/api/embed/");
        if (embed) {
            response.setHeader("Content-Security-Policy", "frame-ancestors *");
        } else {
            response.setHeader("X-Frame-Options", "SAMEORIGIN");
            response.setHeader("Content-Security-Policy", "frame-ancestors 'self'");
        }
        chain.doFilter(request, response);
    }
}
