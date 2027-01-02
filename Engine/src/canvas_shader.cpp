#include "canvas_shader.hpp"
#include "console_subsystem.hpp"
#include "gfx_factory.hpp"
#include "globals.hpp"// provides glad on native, GLES3/gl3.h on Emscripten
#include "gpu_canvas_pass.hpp"
#include <algorithm>
#include <array>
#include <cstring>
#include <fmt/format.h>

static uint32_t ComponentsOf(CanvasValueType type) {
    static constexpr std::array<uint32_t, 15> counts = { 1, 2, 3, 4, 1, 2, 3, 4, 1, 2, 3, 4, 4, 9, 16 };
    return counts[static_cast<size_t>(type)];
}

CanvasShaders::~CanvasShaders() {
    Shutdown();
}

void CanvasShaders::Shutdown() {
    for (auto& [id, shader] : _shaders)
        Release(shader);
    _shaders.clear();
    while (!_buffers.empty())
        DestroyBuffer(_buffers.begin()->first);
    for (auto& [sampling, sampler] : _samplers)
        glDeleteSamplers(1, &sampler);
    _samplers.clear();
    if (!_blocks.empty()) glDeleteBuffers(static_cast<GLsizei>(_blocks.size()), _blocks.data());
    _blocks.clear();
    if (_vertexArray) glDeleteVertexArrays(1, &_vertexArray);
    _vertexArray = 0;
    _fallbackTexture = 0;// goes with the other textures
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    for (auto& [sampling, sampler] : _gpuSamplers)
        wgpuSamplerRelease(sampler);
    _gpuSamplers.clear();
#endif
}

void CanvasShaders::DestroyShader(uint32_t id) {
    auto it = _shaders.find(id);
    if (it == _shaders.end()) return;
    Release(it->second);
    _shaders.erase(it);
}

const std::vector<CanvasShaderSlot>& CanvasShaders::GetSlots(uint32_t id) const {
    static const std::vector<CanvasShaderSlot> none;
    auto it = _shaders.find(id);
    return it == _shaders.end() ? none : it->second.slots;
}

const std::vector<std::pair<std::string, uint32_t>>& CanvasShaders::GetAttributes(uint32_t id) const {
    static const std::vector<std::pair<std::string, uint32_t>> none;
    auto it = _shaders.find(id);
    return it == _shaders.end() ? none : it->second.attributes;
}

uint32_t CanvasShaders::GetFallbackTexture() {
    static constexpr uint8_t transparent[4] = {};
    if (!_fallbackTexture) _fallbackTexture = GfxFactory::UploadTexture2D(transparent, 1, 1).id;
    return _fallbackTexture;
}

// The values come from outside: a list that is too short must not be read past its end.
bool CanvasShaders::CheckValues(const Shader& shader, const CanvasShaderDraw& draw) const {
    const bool isWebGPU = GfxFactory::GetBackend() == GfxBackend::WebGPU;
    size_t needed = 0;
    for (const CanvasShaderSlot& slot : shader.slots) {
        switch (slot.kind) {
        case CanvasShaderSlot::Kind::Value:
            needed += static_cast<size_t>(ComponentsOf(slot.type)) * slot.count;
            break;
        case CanvasShaderSlot::Kind::Block:
            if (needed >= draw.values.size()) return false;
            needed += 1 + (static_cast<size_t>(draw.values[needed]) + 3) / 4;
            break;
        case CanvasShaderSlot::Kind::Texture:
            needed += isWebGPU ? 1 : 2;
            break;
        case CanvasShaderSlot::Kind::Sampler:
            needed += 1;
            break;
        case CanvasShaderSlot::Kind::Storage:
            needed += 3;
            break;
        }
    }
    return needed == draw.values.size();
}

// ===== OpenGL =====

namespace {
    GLuint Compile(GLenum stage, const std::string& source) {
        const GLuint shader = glCreateShader(stage);
        const char* text = source.c_str();
        glShaderSource(shader, 1, &text, nullptr);
        glCompileShader(shader);
        GLint ok = GL_FALSE;
        glGetShaderiv(shader, GL_COMPILE_STATUS, &ok);
        if (ok) return shader;

        std::array<char, 2048> log{};
        glGetShaderInfoLog(shader, static_cast<GLsizei>(log.size()), nullptr, log.data());
        ConsoleSubsystem::Get()->Error(
            fmt::format(
                "Canvas shader: the {} shader: {}", stage == GL_VERTEX_SHADER ? "vertex" : "fragment", log.data()
            )
        );
        glDeleteShader(shader);
        return 0;
    }

    // False for the types this does not know.
    bool DescribeUniform(GLenum type, CanvasShaderSlot& slot) {
        slot.kind = CanvasShaderSlot::Kind::Value;
        switch (type) {
        case GL_FLOAT:
            slot.type = CanvasValueType::Float;
            return true;
        case GL_FLOAT_VEC2:
            slot.type = CanvasValueType::Vec2;
            return true;
        case GL_FLOAT_VEC3:
            slot.type = CanvasValueType::Vec3;
            return true;
        case GL_FLOAT_VEC4:
            slot.type = CanvasValueType::Vec4;
            return true;
        case GL_INT:
        case GL_BOOL:
            slot.type = CanvasValueType::Int;
            return true;
        case GL_INT_VEC2:
        case GL_BOOL_VEC2:
            slot.type = CanvasValueType::IVec2;
            return true;
        case GL_INT_VEC3:
        case GL_BOOL_VEC3:
            slot.type = CanvasValueType::IVec3;
            return true;
        case GL_INT_VEC4:
        case GL_BOOL_VEC4:
            slot.type = CanvasValueType::IVec4;
            return true;
        case GL_UNSIGNED_INT:
            slot.type = CanvasValueType::UInt;
            return true;
        case GL_UNSIGNED_INT_VEC2:
            slot.type = CanvasValueType::UVec2;
            return true;
        case GL_UNSIGNED_INT_VEC3:
            slot.type = CanvasValueType::UVec3;
            return true;
        case GL_UNSIGNED_INT_VEC4:
            slot.type = CanvasValueType::UVec4;
            return true;
        case GL_FLOAT_MAT2:
            slot.type = CanvasValueType::Mat2;
            return true;
        case GL_FLOAT_MAT3:
            slot.type = CanvasValueType::Mat3;
            return true;
        case GL_FLOAT_MAT4:
            slot.type = CanvasValueType::Mat4;
            return true;
        case GL_SAMPLER_2D:
            slot.kind = CanvasShaderSlot::Kind::Texture;
            return true;
        default:
            return false;
        }
    }

    void SetValue(GLint location, const CanvasShaderSlot& slot, const uint32_t* words) {
        // Memory may be looked at as what it holds only through a copy; the lists
        // are short.
        static thread_local std::vector<GLfloat> floats;
        static thread_local std::vector<GLint> ints;
        const size_t length = static_cast<size_t>(ComponentsOf(slot.type)) * slot.count;
        const auto count = static_cast<GLsizei>(slot.count);
        floats.resize(length);
        ints.resize(length);
        std::memcpy(floats.data(), words, length * sizeof(uint32_t));
        std::memcpy(ints.data(), words, length * sizeof(uint32_t));
        switch (slot.type) {
        case CanvasValueType::Float:
            glUniform1fv(location, count, floats.data());
            break;
        case CanvasValueType::Vec2:
            glUniform2fv(location, count, floats.data());
            break;
        case CanvasValueType::Vec3:
            glUniform3fv(location, count, floats.data());
            break;
        case CanvasValueType::Vec4:
            glUniform4fv(location, count, floats.data());
            break;
        case CanvasValueType::Int:
            glUniform1iv(location, count, ints.data());
            break;
        case CanvasValueType::IVec2:
            glUniform2iv(location, count, ints.data());
            break;
        case CanvasValueType::IVec3:
            glUniform3iv(location, count, ints.data());
            break;
        case CanvasValueType::IVec4:
            glUniform4iv(location, count, ints.data());
            break;
        case CanvasValueType::UInt:
            glUniform1uiv(location, count, words);
            break;
        case CanvasValueType::UVec2:
            glUniform2uiv(location, count, words);
            break;
        case CanvasValueType::UVec3:
            glUniform3uiv(location, count, words);
            break;
        case CanvasValueType::UVec4:
            glUniform4uiv(location, count, words);
            break;
        case CanvasValueType::Mat2:
            glUniformMatrix2fv(location, count, GL_FALSE, floats.data());
            break;
        case CanvasValueType::Mat3:
            glUniformMatrix3fv(location, count, GL_FALSE, floats.data());
            break;
        case CanvasValueType::Mat4:
            glUniformMatrix4fv(location, count, GL_FALSE, floats.data());
            break;
        }
    }

    struct GlAttributeFormat {
        GLint size;
        GLenum type;
        bool normalized;
        bool isInteger;
    };

    GlAttributeFormat GlFormatOf(CanvasAttributeFormat format) {
        static constexpr std::array<GlAttributeFormat, 19> formats = { {
            { 1, GL_FLOAT, false, false },
            { 2, GL_FLOAT, false, false },
            { 3, GL_FLOAT, false, false },
            { 4, GL_FLOAT, false, false },
            { 1, GL_INT, false, true },
            { 2, GL_INT, false, true },
            { 3, GL_INT, false, true },
            { 4, GL_INT, false, true },
            { 1, GL_UNSIGNED_INT, false, true },
            { 2, GL_UNSIGNED_INT, false, true },
            { 3, GL_UNSIGNED_INT, false, true },
            { 4, GL_UNSIGNED_INT, false, true },
            { 4, GL_UNSIGNED_BYTE, true, false },
            { 4, GL_BYTE, true, false },
            { 4, GL_UNSIGNED_BYTE, false, true },
            { 2, GL_UNSIGNED_SHORT, true, false },
            { 4, GL_UNSIGNED_SHORT, true, false },
            { 2, GL_HALF_FLOAT, false, false },
            { 4, GL_HALF_FLOAT, false, false },
        } };
        return formats[static_cast<size_t>(format)];
    }

    GLenum GlTopologyOf(PrimitiveTopology topology) {
        switch (topology) {
        case PrimitiveTopology::TriangleStrip:
            return GL_TRIANGLE_STRIP;
        case PrimitiveTopology::Lines:
            return GL_LINES;
        case PrimitiveTopology::LineStrip:
            return GL_LINE_STRIP;
        case PrimitiveTopology::Points:
            return GL_POINTS;
        default:
            return GL_TRIANGLES;
        }
    }
}// namespace

uint32_t CanvasShaders::CreateShader(const CanvasShaderProps& props) {
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    if (GfxFactory::GetBackend() == GfxBackend::WebGPU) {
        WGPUDevice device = GfxFactory::GetWebGPUDevice();
        auto compile = [&](const std::string& source) {
            WGPUShaderSourceWGSL wgsl{};
            wgsl.chain.sType = WGPUSType_ShaderSourceWGSL;
            wgsl.code = { source.c_str(), WGPU_STRLEN };
            WGPUShaderModuleDescriptor desc{};
            desc.nextInChain = reinterpret_cast<WGPUChainedStruct*>(&wgsl);
            return wgpuDeviceCreateShaderModule(device, &desc);
        };
        Shader shader;
        shader.slots = props.slots;
        shader.vertexModule = compile(props.vertex);
        shader.fragmentModule = compile(props.fragment);
        shader.vertexEntry = props.vertexEntry;
        shader.fragmentEntry = props.fragmentEntry;

        uint32_t groupCount = 0;
        for (const CanvasShaderSlot& slot : props.slots)
            groupCount = std::max(groupCount, slot.group + 1);
        for (uint32_t group = 0; group < groupCount; ++group) {
            std::vector<WGPUBindGroupLayoutEntry> entries;
            for (const CanvasShaderSlot& slot : props.slots) {
                if (slot.group != group) continue;
                WGPUBindGroupLayoutEntry& entry = entries.emplace_back();
                entry = {};
                entry.binding = slot.binding;
                entry.visibility = wgsl_stage::both;
                switch (slot.kind) {
                case CanvasShaderSlot::Kind::Texture:
                    entry.texture.sampleType = WGPUTextureSampleType_Float;
                    entry.texture.viewDimension = WGPUTextureViewDimension_2D;
                    break;
                case CanvasShaderSlot::Kind::Sampler:
                    entry.sampler.type = WGPUSamplerBindingType_Filtering;
                    break;
                case CanvasShaderSlot::Kind::Storage:
                    entry.buffer.type = WGPUBufferBindingType_ReadOnlyStorage;
                    break;
                default:
                    entry.buffer.type = WGPUBufferBindingType_Uniform;
                    break;
                }
            }
            WGPUBindGroupLayoutDescriptor desc{};
            desc.entryCount = entries.size();
            desc.entries = entries.data();
            shader.groups.push_back(wgpuDeviceCreateBindGroupLayout(device, &desc));
        }
        WGPUPipelineLayoutDescriptor layout{};
        layout.bindGroupLayoutCount = shader.groups.size();
        layout.bindGroupLayouts = shader.groups.data();
        shader.layout = wgpuDeviceCreatePipelineLayout(device, &layout);

        _shaders.emplace(_nextId, std::move(shader));
        return _nextId++;
    }
#endif

    const GLuint vertex = Compile(GL_VERTEX_SHADER, props.vertex);
    const GLuint fragment = vertex ? Compile(GL_FRAGMENT_SHADER, props.fragment) : 0;
    if (!fragment) {
        glDeleteShader(vertex);
        return 0;
    }
    Shader shader;
    shader.program = glCreateProgram();
    glAttachShader(shader.program, vertex);
    glAttachShader(shader.program, fragment);
    glLinkProgram(shader.program);
    glDeleteShader(vertex);
    glDeleteShader(fragment);
    GLint linked = GL_FALSE;
    glGetProgramiv(shader.program, GL_LINK_STATUS, &linked);
    if (!linked) {
        std::array<char, 2048> log{};
        glGetProgramInfoLog(shader.program, static_cast<GLsizei>(log.size()), nullptr, log.data());
        ConsoleSubsystem::Get()->Error(fmt::format("Canvas shader: linking: {}", log.data()));
        glDeleteProgram(shader.program);
        return 0;
    }

    std::array<char, 256> name{};
    GLint count = 0;
    glGetProgramiv(shader.program, GL_ACTIVE_UNIFORMS, &count);
    for (GLuint i = 0; i < static_cast<GLuint>(count); ++i) {
        GLint length = 0;
        GLenum type = 0;
        glGetActiveUniform(shader.program, i, static_cast<GLsizei>(name.size()), nullptr, &length, &type, name.data());
        const GLint location = glGetUniformLocation(shader.program, name.data());
        if (location < 0) continue;// belongs to a uniform block, or is built in
        CanvasShaderSlot slot;
        slot.name = name.data();
        slot.count = static_cast<uint32_t>(length);
        if (!DescribeUniform(type, slot)) {
            ConsoleSubsystem::Get()->Warn(
                fmt::format("Canvas shader: uniform {} has a type that cannot be set", slot.name)
            );
            continue;
        }
        if (slot.name.ends_with("[0]")) slot.name.resize(slot.name.size() - 3);
        if (slot.kind == CanvasShaderSlot::Kind::Value || length == 1) {
            shader.slots.push_back(slot);
            shader.locations.push_back(location);
            continue;
        }
        // An array of textures: one slot for each.
        for (GLint k = 0; k < length; ++k) {
            CanvasShaderSlot one = slot;
            one.name = fmt::format("{}[{}]", slot.name, k);
            one.count = 1;
            shader.locations.push_back(glGetUniformLocation(shader.program, one.name.c_str()));
            shader.slots.push_back(std::move(one));
        }
    }
    glGetProgramiv(shader.program, GL_ACTIVE_UNIFORM_BLOCKS, &count);
    for (GLuint i = 0; i < static_cast<GLuint>(count); ++i) {
        GLint bytes = 0;
        glGetActiveUniformBlockName(shader.program, i, static_cast<GLsizei>(name.size()), nullptr, name.data());
        glGetActiveUniformBlockiv(shader.program, i, GL_UNIFORM_BLOCK_DATA_SIZE, &bytes);
        glUniformBlockBinding(shader.program, i, i);
        CanvasShaderSlot& slot = shader.slots.emplace_back();
        slot.kind = CanvasShaderSlot::Kind::Block;
        slot.name = name.data();
        slot.count = static_cast<uint32_t>(bytes);
        shader.locations.push_back(static_cast<GLint>(i));
    }
    glGetProgramiv(shader.program, GL_ACTIVE_ATTRIBUTES, &count);
    for (GLuint i = 0; i < static_cast<GLuint>(count); ++i) {
        GLint length = 0;
        GLenum type = 0;
        glGetActiveAttrib(shader.program, i, static_cast<GLsizei>(name.size()), nullptr, &length, &type, name.data());
        const GLint location = glGetAttribLocation(shader.program, name.data());
        if (location >= 0) shader.attributes.emplace_back(name.data(), static_cast<uint32_t>(location));
    }
    _shaders.emplace(_nextId, std::move(shader));
    return _nextId++;
}

void CanvasShaders::Release(Shader& shader) {
    if (shader.program) glDeleteProgram(shader.program);
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    for (auto& [key, pipeline] : shader.pipelines)
        wgpuRenderPipelineRelease(pipeline);
    for (WGPUBindGroupLayout group : shader.groups)
        wgpuBindGroupLayoutRelease(group);
    if (shader.layout) wgpuPipelineLayoutRelease(shader.layout);
    if (shader.vertexModule) wgpuShaderModuleRelease(shader.vertexModule);
    if (shader.fragmentModule) wgpuShaderModuleRelease(shader.fragmentModule);
#endif
}

uint32_t CanvasShaders::CreateBuffer(bool forIndices) {
    VertexBuffer buffer;
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    buffer.forIndices = forIndices;
    if (GfxFactory::GetBackend() == GfxBackend::WebGPU) {
        _buffers.emplace(_nextId, buffer);
        return _nextId++;
    }
#endif
    buffer.target = forIndices ? GL_ELEMENT_ARRAY_BUFFER : GL_ARRAY_BUFFER;
    glGenBuffers(1, &buffer.native);
    _buffers.emplace(_nextId, buffer);
    return _nextId++;
}

void CanvasShaders::UpdateBuffer(uint32_t id, const void* data, size_t bytes) {
    auto it = _buffers.find(id);
    if (it == _buffers.end()) return;
    VertexBuffer& buffer = it->second;
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    if (GfxFactory::GetBackend() == GfxBackend::WebGPU) {
        // Sizes come in fours; an odd number of 16-bit indices does not.
        const size_t whole = (bytes + 3) / 4 * 4;
        if (!buffer.buffer || buffer.bytes < whole) {
            if (buffer.buffer) wgpuBufferRelease(buffer.buffer);
            WGPUBufferDescriptor desc{};
            desc.size = std::max<size_t>(whole, 4);
            desc.usage =
                WGPUBufferUsage_CopyDst
                | (buffer.forIndices ? WGPUBufferUsage_Index : WGPUBufferUsage_Vertex | WGPUBufferUsage_Storage);
            buffer.buffer = wgpuDeviceCreateBuffer(GfxFactory::GetWebGPUDevice(), &desc);
            buffer.bytes = desc.size;
        }
        const size_t even = bytes / 4 * 4;
        if (even) wgpuQueueWriteBuffer(GfxFactory::GetWebGPUQueue(), buffer.buffer, 0, data, even);
        if (even < bytes) {
            uint32_t rest = 0;
            std::memcpy(&rest, static_cast<const uint8_t*>(data) + even, bytes - even);
            wgpuQueueWriteBuffer(GfxFactory::GetWebGPUQueue(), buffer.buffer, even, &rest, sizeof(rest));
        }
        return;
    }
#endif
    // The index binding belongs to the bound vertex array: leave everyone else's alone.
    glBindVertexArray(0);
    glBindBuffer(buffer.target, buffer.native);
    if (bytes == buffer.bytes) {
        glBufferSubData(buffer.target, 0, static_cast<GLsizeiptr>(bytes), data);
    } else {
        glBufferData(buffer.target, static_cast<GLsizeiptr>(bytes), data, GL_DYNAMIC_DRAW);
    }
    glBindBuffer(buffer.target, 0);
    buffer.bytes = bytes;
}

void CanvasShaders::DestroyBuffer(uint32_t id) {
    auto it = _buffers.find(id);
    if (it == _buffers.end()) return;
    if (it->second.native) glDeleteBuffers(1, &it->second.native);
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    if (it->second.buffer) wgpuBufferRelease(it->second.buffer);
#endif
    _buffers.erase(it);
}

uint32_t CanvasShaders::GetSampler(uint32_t sampling) {
    auto it = _samplers.find(sampling);
    if (it != _samplers.end()) return it->second;
    auto wrap = [sampling](uint32_t repeat, uint32_t mirror) {
        return sampling & mirror ? GL_MIRRORED_REPEAT : sampling & repeat ? GL_REPEAT : GL_CLAMP_TO_EDGE;
    };
    const GLint filter = sampling & SAMPLE_NEAREST ? GL_NEAREST : GL_LINEAR;
    GLuint sampler = 0;
    glGenSamplers(1, &sampler);
    glSamplerParameteri(sampler, GL_TEXTURE_MIN_FILTER, filter);
    glSamplerParameteri(sampler, GL_TEXTURE_MAG_FILTER, filter);
    glSamplerParameteri(sampler, GL_TEXTURE_WRAP_S, wrap(SAMPLE_REPEAT_U, SAMPLE_MIRROR_U));
    glSamplerParameteri(sampler, GL_TEXTURE_WRAP_T, wrap(SAMPLE_REPEAT_V, SAMPLE_MIRROR_V));
    _samplers[sampling] = sampler;
    return sampler;
}

void CanvasShaders::Draw(const CanvasShaderDraw& draw) {
    auto it = _shaders.find(draw.shader);
    if (it == _shaders.end() || draw.count == 0 || draw.instances == 0) return;
    const Shader& shader = it->second;
    if (!CheckValues(shader, draw)) {
        ConsoleSubsystem::Get()->Warn("Canvas shader: the values do not fit the shader; not drawn");
        return;
    }

    glUseProgram(shader.program);
    const uint32_t* words = draw.values.data();
    GLuint unit = 0;
    for (size_t i = 0; i < shader.slots.size(); ++i) {
        const CanvasShaderSlot& slot = shader.slots[i];
        if (slot.kind == CanvasShaderSlot::Kind::Value) {
            SetValue(shader.locations[i], slot, words);
            words += static_cast<size_t>(ComponentsOf(slot.type)) * slot.count;
            continue;
        }
        if (slot.kind == CanvasShaderSlot::Kind::Block) {
            const auto point = static_cast<GLuint>(shader.locations[i]);
            const uint32_t bytes = *words++;
            if (_blocks.size() <= point) _blocks.resize(point + 1);
            if (!_blocks[point]) glGenBuffers(1, &_blocks[point]);
            glBindBufferBase(GL_UNIFORM_BUFFER, point, _blocks[point]);
            // As large as the shader takes it to be, or nothing is drawn.
            if (bytes >= slot.count) {
                glBufferData(GL_UNIFORM_BUFFER, bytes, words, GL_STREAM_DRAW);
            } else {
                std::vector<uint32_t> whole((slot.count + 3) / 4);
                std::memcpy(whole.data(), words, bytes);
                glBufferData(GL_UNIFORM_BUFFER, slot.count, whole.data(), GL_STREAM_DRAW);
            }
            words += (static_cast<size_t>(bytes) + 3) / 4;
            continue;
        }
        const uint32_t texture = *words++;
        glActiveTexture(GL_TEXTURE0 + unit);
        glBindTexture(GL_TEXTURE_2D, texture ? texture : GetFallbackTexture());
        glBindSampler(unit, GetSampler(*words++));
        glUniform1i(shader.locations[i], static_cast<GLint>(unit));
        ++unit;
    }

    if (!_vertexArray) glGenVertexArrays(1, &_vertexArray);
    glBindVertexArray(_vertexArray);
    for (const CanvasAttribute& attribute : draw.attributes) {
        auto buffer = _buffers.find(attribute.buffer);
        if (buffer == _buffers.end()) continue;
        const GlAttributeFormat format = GlFormatOf(attribute.format);
        const auto stride = static_cast<GLsizei>(attribute.stride);
        const auto* offset = reinterpret_cast<const void*>(static_cast<uintptr_t>(attribute.offset));
        glBindBuffer(GL_ARRAY_BUFFER, buffer->second.native);
        glEnableVertexAttribArray(attribute.location);
        if (format.isInteger) {
            glVertexAttribIPointer(attribute.location, format.size, format.type, stride, offset);
        } else {
            glVertexAttribPointer(
                attribute.location, format.size, format.type, format.normalized ? GL_TRUE : GL_FALSE, stride, offset
            );
        }
        glVertexAttribDivisor(attribute.location, attribute.perInstance ? 1 : 0);
    }
#if !defined(__EMSCRIPTEN__) && !defined(ANDROID) && !(defined(__APPLE__) && TARGET_OS_IOS)
    // OpenGL ES always takes the size of points from the shader.
    if (draw.topology == PrimitiveTopology::Points) glEnable(GL_PROGRAM_POINT_SIZE);
#endif

    const GLenum mode = GlTopologyOf(draw.topology);
    const auto count = static_cast<GLsizei>(draw.count);
    const auto instances = static_cast<GLsizei>(draw.instances);
    auto indices = _buffers.find(draw.indexBuffer);
    if (indices != _buffers.end()) {
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, indices->second.native);
        const size_t offset = static_cast<size_t>(draw.first) * (draw.wideIndices ? 4 : 2);
        glDrawElementsInstanced(
            mode,
            count,
            draw.wideIndices ? GL_UNSIGNED_INT : GL_UNSIGNED_SHORT,
            reinterpret_cast<const void*>(offset),
            instances
        );
    } else {
        glDrawArraysInstanced(mode, static_cast<GLint>(draw.first), count, instances);
    }

    // Nothing of this may reach the next draw: samplers override the textures' own
    // settings, and a leftover input would be read along.
    for (const CanvasAttribute& attribute : draw.attributes)
        glDisableVertexAttribArray(attribute.location);
    glBindVertexArray(0);
    for (GLuint i = 0; i < unit; ++i)
        glBindSampler(i, 0);
}

// ===== WebGPU =====

#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
static constexpr uint32_t BLOCK_ALIGNMENT = 256;

static WGPUVertexFormat GpuFormatOf(CanvasAttributeFormat format) {
    static constexpr std::array<WGPUVertexFormat, 19> formats = {
        WGPUVertexFormat_Float32,   WGPUVertexFormat_Float32x2, WGPUVertexFormat_Float32x3, WGPUVertexFormat_Float32x4,
        WGPUVertexFormat_Sint32,    WGPUVertexFormat_Sint32x2,  WGPUVertexFormat_Sint32x3,  WGPUVertexFormat_Sint32x4,
        WGPUVertexFormat_Uint32,    WGPUVertexFormat_Uint32x2,  WGPUVertexFormat_Uint32x3,  WGPUVertexFormat_Uint32x4,
        WGPUVertexFormat_Unorm8x4,  WGPUVertexFormat_Snorm8x4,  WGPUVertexFormat_Uint8x4,   WGPUVertexFormat_Unorm16x2,
        WGPUVertexFormat_Unorm16x4, WGPUVertexFormat_Float16x2, WGPUVertexFormat_Float16x4,
    };
    return formats[static_cast<size_t>(format)];
}

static WGPUPrimitiveTopology GpuTopologyOf(PrimitiveTopology topology) {
    switch (topology) {
    case PrimitiveTopology::TriangleStrip:
        return WGPUPrimitiveTopology_TriangleStrip;
    case PrimitiveTopology::Lines:
        return WGPUPrimitiveTopology_LineList;
    case PrimitiveTopology::LineStrip:
        return WGPUPrimitiveTopology_LineStrip;
    case PrimitiveTopology::Points:
        return WGPUPrimitiveTopology_PointList;
    default:
        return WGPUPrimitiveTopology_TriangleList;
    }
}

uint32_t CanvasShaders::StageBlocks(const CanvasShaderDraw& draw, std::vector<uint8_t>& staging) const {
    const auto first = static_cast<uint32_t>(staging.size());
    auto it = _shaders.find(draw.shader);
    if (it == _shaders.end() || !CheckValues(it->second, draw)) return first;
    const uint32_t* words = draw.values.data();
    for (const CanvasShaderSlot& slot : it->second.slots) {
        if (slot.kind != CanvasShaderSlot::Kind::Block) {
            words += slot.kind == CanvasShaderSlot::Kind::Storage ? 3 : 1;
            continue;
        }
        const uint32_t bytes = *words++;
        const size_t at = staging.size();
        staging.resize(at + std::max((bytes + BLOCK_ALIGNMENT - 1) / BLOCK_ALIGNMENT, 1u) * BLOCK_ALIGNMENT);
        std::memcpy(staging.data() + at, words, bytes);
        words += (static_cast<size_t>(bytes) + 3) / 4;
    }
    return first;
}

std::vector<CanvasShaders::Stream> CanvasShaders::StreamsOf(const CanvasShaderDraw& draw) {
    std::vector<Stream> streams;
    for (const CanvasAttribute& a : draw.attributes) {
        // Attributes that lie one after the other instead of side by side start
        // further into the buffer than one step.
        const uint32_t base = a.offset >= a.stride ? a.offset : 0;
        auto it = std::find_if(streams.begin(), streams.end(), [&](const Stream& s) {
            return s.buffer == a.buffer && s.base == base && s.stride == a.stride && s.perInstance == a.perInstance;
        });
        if (it == streams.end()) it = streams.insert(streams.end(), { a.buffer, base, a.stride, a.perInstance, {} });
        WGPUVertexAttribute& attribute = it->attributes.emplace_back();
        attribute = {};
        attribute.format = GpuFormatOf(a.format);
        attribute.offset = a.offset - base;
        attribute.shaderLocation = a.location;
    }
    return streams;
}

WGPURenderPipeline CanvasShaders::GetPipeline(
    Shader& shader,
    const PassFormat& format,
    const CanvasShaderDraw& draw,
    const std::vector<Stream>& streams,
    BlendMode blendMode
) {
    std::string key = fmt::format(
        "{} {} {} {} {} {} {} {} {}",
        static_cast<int>(format.color),
        format.samples,
        format.hasDepth,
        static_cast<int>(format.depthCompare),
        static_cast<int>(draw.topology),
        draw.wideIndices,
        static_cast<int>(blendMode),
        draw.flags,
        draw.depthBias
    );
    for (const Stream& stream : streams) {
        key += fmt::format("|{} {}", stream.stride, stream.perInstance);
        for (const WGPUVertexAttribute& a : stream.attributes)
            key += fmt::format(" {},{},{}", static_cast<int>(a.format), a.offset, a.shaderLocation);
    }
    auto known = shader.pipelines.find(key);
    if (known != shader.pipelines.end()) return known->second;

    std::vector<WGPUVertexBufferLayout> buffers;
    for (const Stream& stream : streams) {
        WGPUVertexBufferLayout& buffer = buffers.emplace_back();
        buffer = {};
        buffer.arrayStride = stream.stride;
        buffer.stepMode = stream.perInstance ? WGPUVertexStepMode_Instance : WGPUVertexStepMode_Vertex;
        buffer.attributeCount = stream.attributes.size();
        buffer.attributes = stream.attributes.data();
    }
    const WGPUBlendState blend = GpuBlendStateOf(GPUCanvasPass::MapBlend(blendMode));
    WGPUColorTargetState color{};
    color.format = format.color;
    color.blend = blendMode == BlendMode::None ? nullptr : &blend;
    color.writeMask = WGPUColorWriteMask_All;
    WGPUFragmentState fragment{};
    fragment.module = shader.fragmentModule;
    fragment.entryPoint = { shader.fragmentEntry.c_str(), WGPU_STRLEN };
    fragment.targetCount = 1;
    fragment.targets = &color;
    WGPUDepthStencilState depth{};
    depth.format = WGPUTextureFormat_Depth32Float;
    const bool testsDepth = draw.flags & DRAW_TEST_DEPTH;
    depth.depthWriteEnabled =
        testsDepth && draw.flags & DRAW_WRITE_DEPTH ? WGPUOptionalBool_True : WGPUOptionalBool_False;
    depth.depthCompare = testsDepth ? WGPUCompareFunction_Less : format.depthCompare;
    const bool isFilled =
        draw.topology == PrimitiveTopology::Triangles || draw.topology == PrimitiveTopology::TriangleStrip;
    if (draw.depthBias && isFilled) {
        depth.depthBias = draw.depthBias;
        depth.depthBiasSlopeScale = 1.0f;
    }
    depth.stencilFront.compare = WGPUCompareFunction_Always;
    depth.stencilBack.compare = WGPUCompareFunction_Always;
    depth.stencilReadMask = 0xFFFFFFFFu;
    depth.stencilWriteMask = 0xFFFFFFFFu;

    WGPURenderPipelineDescriptor desc{};
    desc.layout = shader.layout;
    desc.vertex.module = shader.vertexModule;
    desc.vertex.entryPoint = { shader.vertexEntry.c_str(), WGPU_STRLEN };
    desc.vertex.bufferCount = buffers.size();
    desc.vertex.buffers = buffers.data();
    desc.fragment = &fragment;
    desc.depthStencil = format.hasDepth ? &depth : nullptr;
    desc.primitive.topology = GpuTopologyOf(draw.topology);
    if (draw.indexBuffer
        && (draw.topology == PrimitiveTopology::TriangleStrip || draw.topology == PrimitiveTopology::LineStrip)) {
        desc.primitive.stripIndexFormat = draw.wideIndices ? WGPUIndexFormat_Uint32 : WGPUIndexFormat_Uint16;
    }
    desc.primitive.frontFace = draw.flags & DRAW_CLOCKWISE_FRONT ? WGPUFrontFace_CW : WGPUFrontFace_CCW;
    desc.primitive.cullMode = draw.flags & DRAW_CULL_BACK ? WGPUCullMode_Back : WGPUCullMode_None;
    desc.multisample.count = format.samples;
    desc.multisample.mask = 0xFFFFFFFFu;
    WGPURenderPipeline pipeline = wgpuDeviceCreateRenderPipeline(GfxFactory::GetWebGPUDevice(), &desc);
    shader.pipelines[key] = pipeline;
    return pipeline;
}

WGPUSampler CanvasShaders::GetGpuSampler(uint32_t sampling) {
    auto it = _gpuSamplers.find(sampling);
    if (it != _gpuSamplers.end()) return it->second;
    auto wrap = [sampling](uint32_t repeat, uint32_t mirror) {
        return sampling & mirror   ? WGPUAddressMode_MirrorRepeat
               : sampling & repeat ? WGPUAddressMode_Repeat
                                   : WGPUAddressMode_ClampToEdge;
    };
    WGPUSamplerDescriptor desc = gpuSamplerDesc();
    desc.addressModeU = wrap(SAMPLE_REPEAT_U, SAMPLE_MIRROR_U);
    desc.addressModeV = wrap(SAMPLE_REPEAT_V, SAMPLE_MIRROR_V);
    desc.minFilter = desc.magFilter = sampling & SAMPLE_NEAREST ? WGPUFilterMode_Nearest : WGPUFilterMode_Linear;
    WGPUSampler sampler = wgpuDeviceCreateSampler(GfxFactory::GetWebGPUDevice(), &desc);
    _gpuSamplers[sampling] = sampler;
    return sampler;
}

void CanvasShaders::Record(
    WGPURenderPassEncoder pass,
    const PassFormat& format,
    const CanvasShaderDraw& draw,
    BlendMode blendMode,
    WGPUBuffer uniforms,
    uint32_t firstBlock
) {
    auto it = _shaders.find(draw.shader);
    if (it == _shaders.end() || draw.count == 0 || draw.instances == 0) return;
    Shader& shader = it->second;
    if (!CheckValues(shader, draw)) {
        ConsoleSubsystem::Get()->Warn("Canvas shader: the values do not fit the shader; not drawn");
        return;
    }
    const std::vector<Stream> streams = StreamsOf(draw);
    for (const Stream& stream : streams) {
        auto buffer = _buffers.find(stream.buffer);
        if (buffer == _buffers.end() || !buffer->second.buffer) return;
    }
    auto indices = _buffers.find(draw.indexBuffer);
    if (draw.indexBuffer && (indices == _buffers.end() || !indices->second.buffer)) return;

    WGPUDevice device = GfxFactory::GetWebGPUDevice();
    std::vector<GpuBindGroupBuilder> groups;
    for (WGPUBindGroupLayout layout : shader.groups)
        groups.emplace_back(device, layout);
    const uint32_t* words = draw.values.data();
    uint32_t block = firstBlock;
    for (const CanvasShaderSlot& slot : shader.slots) {
        const uint32_t word = *words++;
        GpuBindGroupBuilder& group = groups[slot.group];
        switch (slot.kind) {
        case CanvasShaderSlot::Kind::Texture: {
            WGPUTexture texture = word ? GfxFactory::GetWGPUTexture(word) : nullptr;
            group.texture(slot.binding, texture ? texture : GfxFactory::GetWGPUTexture(GetFallbackTexture()));
            break;
        }
        case CanvasShaderSlot::Kind::Sampler:
            group.sampler(slot.binding, GetGpuSampler(word));
            break;
        case CanvasShaderSlot::Kind::Storage: {
            auto buffer = _buffers.find(word);
            const uint32_t offset = *words++;
            const uint32_t bytes = *words++;
            if (buffer == _buffers.end() || !buffer->second.buffer) return;
            group.buffer(slot.binding, buffer->second.buffer, bytes, offset);
            break;
        }
        default:
            group.buffer(slot.binding, uniforms, std::max<uint32_t>((word + 15) / 16 * 16, 16), block);
            block += std::max((word + BLOCK_ALIGNMENT - 1) / BLOCK_ALIGNMENT, 1u) * BLOCK_ALIGNMENT;
            words += (static_cast<size_t>(word) + 3) / 4;
            break;
        }
    }

    wgpuRenderPassEncoderSetPipeline(pass, GetPipeline(shader, format, draw, streams, blendMode));
    for (uint32_t i = 0; i < groups.size(); ++i) {
        WGPUBindGroup group = groups[i].build();
        wgpuRenderPassEncoderSetBindGroup(pass, i, group, 0, nullptr);
        wgpuBindGroupRelease(group);
    }
    for (uint32_t i = 0; i < streams.size(); ++i) {
        wgpuRenderPassEncoderSetVertexBuffer(
            pass, i, _buffers[streams[i].buffer].buffer, streams[i].base, WGPU_WHOLE_SIZE
        );
    }
    if (draw.indexBuffer) {
        wgpuRenderPassEncoderSetIndexBuffer(
            pass,
            indices->second.buffer,
            draw.wideIndices ? WGPUIndexFormat_Uint32 : WGPUIndexFormat_Uint16,
            0,
            WGPU_WHOLE_SIZE
        );
        wgpuRenderPassEncoderDrawIndexed(pass, draw.count, draw.instances, draw.first, 0, 0);
    } else {
        wgpuRenderPassEncoderDraw(pass, draw.count, draw.instances, draw.first, 0);
    }
}
#endif// AE_USE_WEBGPU && __EMSCRIPTEN__
