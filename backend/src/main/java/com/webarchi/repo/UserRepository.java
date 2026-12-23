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

    public record UserRow(UUID id, String username, String displayName, String passwordHash,
                          Instant createdAt, boolean isAdmin, boolean disabled) {
    }

    private static final RowMapper<UserRow> MAPPER = (rs, i) -> new UserRow(
            rs.getObject("id", UUID.class),
            rs.getString("username"),
            rs.getString("display_name"),
            rs.getString("password_hash"),
            rs.getTimestamp("created_at").toInstant(),
            rs.getBoolean("is_admin"),
            rs.getBoolean("disabled"));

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
        jdbc.update("""
                insert into users(id, username, display_name, password_hash, created_at, is_admin, disabled)
                values (?, ?, ?, ?, ?, ?, ?)
                """,
                user.id(), user.username(), user.displayName(), user.passwordHash(),
                Timestamp.from(user.createdAt()), user.isAdmin(), user.disabled());
    }

    public void updatePassword(UUID id, String passwordHash) {
        jdbc.update("update users set password_hash = ?, token_version = token_version + 1 where id = ?",
                passwordHash, id);
    }

    public Integer getTokenVersion(UUID id) {
        return jdbc.query("select token_version from users where id = ? and disabled = false",
                (rs, i) -> rs.getInt(1), id).stream().findFirst().orElse(null);
    }

    public List<UserRow> searchByUsername(String query, int limit) {
        String pattern = query.toLowerCase().replace("%", "").replace("_", "") + "%";
        return jdbc.query("select * from users where username like ? and disabled = false order by username limit ?",
                MAPPER, pattern, limit);
    }

    public List<UserRow> listAll() {
        return jdbc.query("select * from users order by created_at, username", MAPPER);
    }

    public void updateDisplayName(UUID id, String displayName) {
        jdbc.update("update users set display_name = ? where id = ?", displayName, id);
    }

    public void updateAdmin(UUID id, boolean isAdmin) {
        jdbc.update("update users set is_admin = ? where id = ?", isAdmin, id);
    }

    public void setDisabled(UUID id, boolean disabled) {
        jdbc.update("update users set disabled = ?, token_version = token_version + 1 where id = ?",
                disabled, id);
    }

    public int countAll() {
        Integer count = jdbc.queryForObject("select count(*) from users", Integer.class);
        return count == null ? 0 : count;
    }

    public int countActiveAdmins() {
        Integer count = jdbc.queryForObject(
                "select count(*) from users where is_admin = true and disabled = false", Integer.class);
        return count == null ? 0 : count;
    }

    public int countOwnedProjects(UUID userId) {
        Integer count = jdbc.queryForObject("select count(*) from projects where owner_id = ?", Integer.class, userId);
        return count == null ? 0 : count;
    }

    public int delete(UUID id) {
        return jdbc.update("delete from users where id = ?", id);
    }
}
