#pragma once
#include <emscripten/bind.h>
#include <emscripten/val.h>
#include <glm/vec2.hpp>
#include <glm/vec3.hpp>
#include <glm/vec4.hpp>

// Reads `name` from a JavaScript options object, or the fallback when it is
// absent: what sol's table.get_or does for the Lua frontend.
template<typename T> T GetOr(const emscripten::val& options, const char* name, T fallback) {
    if (options.isUndefined() || options.isNull()) return fallback;
    const emscripten::val value = options[name];
    return value.isUndefined() || value.isNull() ? fallback : value.as<T>();
}
