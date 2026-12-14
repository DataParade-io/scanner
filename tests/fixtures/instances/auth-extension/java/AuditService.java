package com.example.service;

import java.util.function.Supplier;

public class AuditService implements Supplier<String> {

    public String get() {
        return "audit";
    }
}
