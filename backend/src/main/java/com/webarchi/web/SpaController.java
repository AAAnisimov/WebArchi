package com.webarchi.web;

import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/**
 * Forwards SPA routes to index.html (static resource packaged into the jar).
 */
@Controller
public class SpaController {

    @GetMapping({"/", "/login", "/register", "/projects", "/project/{id}", "/invite/{token}", "/embed/{token}", "/admin"})
    public String index(HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
        response.setHeader("Pragma", "no-cache");
        response.setDateHeader("Expires", 0);
        return "forward:/index.html";
    }
}
