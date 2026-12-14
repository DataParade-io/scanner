package com.acme.shop;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/customers")
public class CustomersController {

    @GetMapping("/{id}")
    public String byId(Long id) {
        return "customer";
    }

    @PostMapping
    public String create(String name) {
        return name;
    }
}
