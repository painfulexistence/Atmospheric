#pragma once
#include "globals.hpp"
#include "render_list.hpp"
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
#include <webgpu/webgpu.h>
#endif

// The GPU's copy of some places: one mat4 for each instance.
class InstanceBuffer {
public:
    // The one of these places, brought up to date. Nothing is uploaded when they are as
    // they were, and only the part that changed when it is small.
    static const InstanceBuffer& Of(RenderList::Places& places);

    InstanceBuffer();
    ~InstanceBuffer();
    InstanceBuffer(const InstanceBuffer&) = delete;
    InstanceBuffer& operator=(const InstanceBuffer&) = delete;

    GLuint GetGL() const {
        return _gl;
    }
    // Unlike the names of OpenGL, never given to another.
    uint64_t GetSerial() const {
        return _serial;
    }
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    WGPUBuffer GetGPU() const {
        return _gpu;
    }
#endif

private:
    GLuint _gl = 0;
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    WGPUBuffer _gpu = nullptr;
#endif
    uint64_t _serial = 0;
    uint64_t _version = 0;
    size_t _capacity = 0;

    void Upload(const RenderList::Places& places);
};
