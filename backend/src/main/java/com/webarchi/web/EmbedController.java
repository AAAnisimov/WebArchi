package com.webarchi.web;

import com.webarchi.service.ProjectService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Public read-only API for Confluence/iframe embeds. Access is granted by an
 * unguessable project embed token; no user session or editing rights are used.
 */
@RestController
@RequestMapping("/api/embed")
public class EmbedController {

    private final ProjectService projects;

    public EmbedController(ProjectService projects) {
        this.projects = projects;
    }

    @GetMapping("/{token}")
    public ProjectService.EmbedSnapshot snapshot(@PathVariable String token) {
        return projects.getEmbedSnapshot(token);
    }
}
