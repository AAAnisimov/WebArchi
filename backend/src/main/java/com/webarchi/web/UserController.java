package com.webarchi.web;

import com.webarchi.repo.UserRepository.UserRow;
import com.webarchi.security.AuthFilter;
import com.webarchi.service.ProjectService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/users")
public class UserController {

    public record UserSearchResult(String id, String username, String displayName) {
    }

    private final ProjectService projects;

    public UserController(ProjectService projects) {
        this.projects = projects;
    }

    @GetMapping("/search")
    public List<UserSearchResult> search(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                          @RequestParam("q") String query) {
        return projects.searchUsers(query, userId).stream()
                .map(this::toResult)
                .toList();
    }

    private UserSearchResult toResult(UserRow user) {
        return new UserSearchResult(user.id().toString(), user.username(), user.displayName());
    }
}
