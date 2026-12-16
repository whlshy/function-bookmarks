package com.example

trait Notifier {
    void notify(String msg) {
        println "notify: ${msg}"
    }
}

class PipelineHelper implements Notifier {
    PipelineHelper(String env) {
        this.env = env
    }

    def run(Map config = [:]) {
        if (config.skip) {
            return false
        }
        return true
    }

    static parseTag(String raw) {
        return raw.replaceAll(/\{[^}]+\}/, '')
    }
}

def call(Map config = [:]) {
    return new PipelineHelper(config.env ?: 'dev')
}

def formatLabel = { String name ->
    return "[${name}]"
}
