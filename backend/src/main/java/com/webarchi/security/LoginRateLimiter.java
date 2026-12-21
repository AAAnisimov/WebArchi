package com.webarchi.security;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * In-memory login failure limiter (per username, per application instance).
 * A successful login resets the counter; after the threshold the account is temporarily
 * blocked for the configured window. In a clustered deployment each instance keeps its own
 * counters (documented limitation).
 */
@Component
public class LoginRateLimiter {

    private final int maxFailures;
    private final Duration window;
    private final Map<String, Deque<Instant>> failures = new ConcurrentHashMap<>();

    public LoginRateLimiter(@Value("${app.login-rate-limit.max-failures:10}") int maxFailures,
                            @Value("${app.login-rate-limit.window-minutes:5}") long windowMinutes) {
        this.maxFailures = Math.max(1, maxFailures);
        this.window = Duration.ofMinutes(Math.max(1, windowMinutes));
    }

    public boolean isBlocked(String key) {
        Deque<Instant> timestamps = failures.get(key);
        if (timestamps == null) {
            return false;
        }
        synchronized (timestamps) {
            prune(timestamps);
            return timestamps.size() >= maxFailures;
        }
    }

    public void recordFailure(String key) {
        Deque<Instant> timestamps = failures.computeIfAbsent(key, k -> new ArrayDeque<>());
        synchronized (timestamps) {
            prune(timestamps);
            timestamps.addLast(Instant.now());
        }
    }

    public void reset(String key) {
        failures.remove(key);
    }

    private void prune(Deque<Instant> timestamps) {
        Instant cutoff = Instant.now().minus(window);
        while (!timestamps.isEmpty() && timestamps.peekFirst().isBefore(cutoff)) {
            timestamps.removeFirst();
        }
    }
}
