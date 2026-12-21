package com.webarchi.repo;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public class UserRepository {

    public record UserRow(UUID id, String username, String displayName, String passwordHash, Instant createdAt) {
    }

    private static final RowMapper<UserRow> MAPPER = (rs, i) -> new UserRow(
            rs.getObject("id", UUID.class),
            rs.getString("username"),
            rs.getString("display_name"),
            rs.getString("password_hash"),
            rs.getTimestamp("created_at").toInstant());

    private final JdbcTemplate jdbc;

    public UserRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<UserRow> findByUsername(String username) {
        return jdbc.query("select * from users where username = ?", MAPPER, username).stream().findFirst();
    }

    public Optional<UserRow> findById(UUID id) {
        return jdbc.query("select * from users where id = ?", MAPPER, id).stream().findFirst();
    }

    public void insert(UserRow user) {
        jdbc.update("insert into users(id, username, display_name, password_hash, created_at) values (?, ?, ?, ?, ?)",
                user.id(), user.username(), user.displayName(), user.passwordHash(), Timestamp.from(user.createdAt()));
    }

    public void updatePassword(UUID id, String passwordHash) {
        jdbc.update("update users set password_hash = ?, token_version = token_version + 1 where id = ?",
                passwordHash, id);
    }

    public Integer getTokenVersion(UUID id) {
        return jdbc.query("select token_version from users where id = ?",
                (rs, i) -> rs.getInt(1), id).stream().findFirst().orElse(null);
    }

    public List<UserRow> searchByUsername(String query, int limit) {
        String pattern = query.toLowerCase().replace("%", "").replace("_", "") + "%";
        return jdbc.query("select * from users where username like ? order by username limit ?",
                MAPPER, pattern, limit);
    }
}
