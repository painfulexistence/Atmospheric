#include "instance_buffer.hpp"
#include "gfx_factory.hpp"
#include <algorithm>

InstanceBuffer::InstanceBuffer() {
    static uint64_t births = 0;
    _serial = ++births;
    if (GfxFactory::GetBackend() != GfxBackend::WebGPU) glGenBuffers(1, &_gl);
}

InstanceBuffer::~InstanceBuffer() {
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    if (_gpu) wgpuBufferRelease(_gpu);
#endif
    if (_gl) glDeleteBuffers(1, &_gl);
}

const InstanceBuffer& InstanceBuffer::Of(RenderList::Places& places) {
    if (!places.buffer) places.buffer = std::make_shared<InstanceBuffer>();
    if (places.buffer->_version != places.version) places.buffer->Upload(places);
    return *places.buffer;
}

void InstanceBuffer::Upload(const RenderList::Places& places) {
    const size_t count = places.data.size();
    const size_t changed = places.changedTo - places.changedFrom;
    const bool isPart = _version && places.previous == _version && count <= _capacity && changed * 2 < count;
    _version = places.version;
    if (!count) return;

    constexpr size_t SIZE = sizeof(glm::mat4);
    const size_t first = isPart ? places.changedFrom : 0;
    const size_t amount = isPart ? changed : count;
    const bool fits = count <= _capacity;
    if (!fits) _capacity = std::max(count, _capacity + _capacity / 2);

#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    if (GfxFactory::GetBackend() == GfxBackend::WebGPU) {
        if (!fits) {
            if (_gpu) wgpuBufferRelease(_gpu);
            WGPUBufferDescriptor desc{};
            desc.usage = WGPUBufferUsage_Vertex | WGPUBufferUsage_CopyDst;
            desc.size = _capacity * SIZE;
            _gpu = wgpuDeviceCreateBuffer(GfxFactory::GetWebGPUDevice(), &desc);
        }
        if (amount)
            wgpuQueueWriteBuffer(
                GfxFactory::GetWebGPUQueue(), _gpu, first * SIZE, places.data.data() + first, amount * SIZE
            );
        return;
    }
#endif
    glBindBuffer(GL_ARRAY_BUFFER, _gl);
    // A new store for all of it, so that the GPU can go on with the old one.
    if (!isPart) glBufferData(GL_ARRAY_BUFFER, _capacity * SIZE, nullptr, GL_DYNAMIC_DRAW);
    if (amount) glBufferSubData(GL_ARRAY_BUFFER, first * SIZE, amount * SIZE, places.data.data() + first);
}
