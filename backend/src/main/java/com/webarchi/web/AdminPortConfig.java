package com.webarchi.web;

import org.apache.catalina.connector.Connector;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.web.embedded.tomcat.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Adds a second HTTP connector for the administrative UI/API. The admin port is
 * expected to be reachable only from a private network / SSH tunnel and must not
 * be published through the public reverse proxy.
 */
@Configuration
public class AdminPortConfig {

    @Bean
    public WebServerFactoryCustomizer<TomcatServletWebServerFactory> adminPortCustomizer(
            @Value("${app.admin-port:8081}") int adminPort,
            @Value("${server.port:8080}") int mainPort) {
        return factory -> {
            if (adminPort > 0 && adminPort != mainPort) {
                Connector connector = new Connector(TomcatServletWebServerFactory.DEFAULT_PROTOCOL);
                connector.setPort(adminPort);
                factory.addAdditionalTomcatConnectors(connector);
            }
        };
    }
}
