package com.webarchi.security;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.UUID;

@Service
public class TokenService {

    private final SecretKey key;
    private final Duration expiry;

    public TokenService(@Value("${app.jwt-secret}") String secret,
                        @Value("${app.jwt-expiry-hours:168}") long expiryHours) {
        byte[] bytes = secret.getBytes(StandardCharsets.UTF_8);
        if (bytes.length < 32) {
            throw new IllegalStateException("app.jwt-secret must be at least 32 bytes");
        }
        this.key = Keys.hmacShaKeyFor(bytes);
        this.expiry = Duration.ofHours(expiryHours);
    }

    public record ParsedToken(UUID userId, int version) {
    }

    public String createToken(UUID userId, String username, int version) {
        Instant now = Instant.now();
        return Jwts.builder()
                .subject(userId.toString())
                .claim("username", username)
                .claim("ver", version)
                .issuedAt(Date.from(now))
                .expiration(Date.from(now.plus(expiry)))
                .signWith(key)
                .compact();
    }

    /**
     * @return parsed user id and token version, or null if the token is missing/invalid/expired
     */
    public ParsedToken parse(String token) {
        if (token == null || token.isBlank()) {
            return null;
        }
        try {
            Claims claims = Jwts.parser().verifyWith(key).build().parseSignedClaims(token).getPayload();
            Integer version = claims.get("ver", Integer.class);
            return new ParsedToken(UUID.fromString(claims.getSubject()), version == null ? 0 : version);
        } catch (Exception e) {
            return null;
        }
    }
}
