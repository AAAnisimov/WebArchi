package com.webarchi;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class WebArchiApplication {

    public static void main(String[] args) {
        SpringApplication.run(WebArchiApplication.class, args);
    }
}
