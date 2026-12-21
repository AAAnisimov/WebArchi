package com.webarchi.web;

import com.webarchi.security.AuthFilter;
import com.webarchi.service.ProjectService;
import com.webarchi.service.ProjectService.AcceptedInvite;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

@RestController
@RequestMapping("/api/invites")
public class InviteController {

    private final ProjectService projects;

    public InviteController(ProjectService projects) {
        this.projects = projects;
    }

    @PostMapping("/{token}/accept")
    public AcceptedInvite accept(@RequestAttribute(AuthFilter.ATTR_USER_ID) UUID userId,
                                 @PathVariable String token) {
        return projects.acceptInvite(token, userId);
    }
}
