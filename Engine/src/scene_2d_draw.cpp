// The GPU half of Scene2D: its shader, its buffers and the calls that draw.
#include "gfx_factory.hpp"
#include "scene_2d.hpp"
#include <algorithm>
#include <cstring>
#include <fmt/format.h>

using Columns = Scene2DColumns;

static const char* const VERTEX_GLSL = R"(
uniform vec4 uProjection;
uniform vec4 uAxes;
uniform vec4 uOrigin;
uniform vec4 uColor;
layout(location = 0) in vec2 aPosition;
layout(location = 1) in vec2 aUV;
layout(location = 2) in vec4 aColor;
layout(location = 3) in uvec4 aFlags;
out vec2 vUV;
out vec4 vColor;
flat out uint vTexture;
void main() {
    vec2 p = uAxes.xy * aPosition.x + uAxes.zw * aPosition.y + uOrigin.xy;
    if (aFlags.y != 0u) p = floor(p + 0.5);
    gl_Position = vec4(p * uProjection.xy + uProjection.zw, 0.0, 1.0);
    vUV = aUV;
    vColor = vec4(aColor.rgb * aColor.a, aColor.a) * uColor;
    vTexture = aFlags.x;
}
)";

static std::string FragmentGLSL(uint32_t textureCount) {
    std::string source = fmt::format("uniform sampler2D uTextures[{}];\n", textureCount)
                         + "in vec2 vUV;\nin vec4 vColor;\nflat in uint vTexture;\nout vec4 color;\n"
                         "void main() {\n    vec4 texel = vec4(1.0);\n    switch (int(vTexture)) {\n";
    for (uint32_t i = 0; i < textureCount; ++i)
        source += fmt::format("    case {0}: texel = texture(uTextures[{0}], vUV); break;\n", i);
    return source + "    }\n    color = texel * vColor;\n}\n";
}

static std::string SourceWGSL(uint32_t textureCount) {
    std::string source = R"(
struct Place { projection: vec4f, axes: vec4f, origin: vec4f, color: vec4f }
@group(0) @binding(0) var<uniform> place: Place;
@group(0) @binding(1) var smooth_: sampler;
@group(0) @binding(2) var nearest: sampler;
struct Out {
    @builtin(position) position: vec4f,
    @location(0) uv: vec2f,
    @location(1) color: vec4f,
    @location(2) @interpolate(flat) texture: u32,
}
@vertex fn vs(
    @location(0) position: vec2f, @location(1) uv: vec2f, @location(2) color: vec4f, @location(3) flags: vec4u
) -> Out {
    var p = place.axes.xy * position.x + place.axes.zw * position.y + place.origin.xy;
    if (flags.y != 0u) { p = floor(p + 0.5); }
    var out: Out;
    out.position = vec4f(p * place.projection.xy + place.projection.zw, 0.0, 1.0);
    out.uv = uv;
    out.color = vec4f(color.rgb * color.a, color.a) * place.color;
    out.texture = flags.x;
    return out;
}
fn read(picture: texture_2d<f32>, index: u32, uv: vec2f) -> vec4f {
    if (((u32(place.origin.z) >> index) & 1u) != 0u) { return textureSampleLevel(picture, nearest, uv, 0.0); }
    return textureSampleLevel(picture, smooth_, uv, 0.0);
}
)";
    std::string cases;
    for (uint32_t i = 0; i < textureCount; ++i) {
        source += fmt::format("@group(1) @binding({0}) var t{0}: texture_2d<f32>;\n", i);
        cases += fmt::format("        case {0}u: {{ texel = read(t{0}, {0}u, in.uv); }}\n", i);
    }
    return source + "@fragment fn fs(in: Out) -> @location(0) vec4f {\n    var texel = vec4f(1.0);\n"
           + "    switch (in.texture) {\n" + cases + "        default: {}\n    }\n    return texel * in.color;\n}\n";
}

const Scene2D::BatchShader& Scene2D::ShaderFor(uint32_t textureCount) {
    BatchShader& shader = *std::find_if(_batchShaders.begin(), _batchShaders.end() - 1, [&](const BatchShader& s) {
        return s.textureCount >= textureCount;
    });
    if (shader.id) return shader;
    CanvasShaderProps props;
    if (GfxFactory::GetBackend() == GfxBackend::WebGPU) {
        props.vertex = props.fragment = SourceWGSL(shader.textureCount);
        props.vertexEntry = "vs";
        props.fragmentEntry = "fs";
        using Kind = CanvasShaderSlot::Kind;
        props.slots = { { .kind = Kind::Block, .name = {}, .binding = 0 },
                        { .kind = Kind::Sampler, .name = {}, .binding = 1 },
                        { .kind = Kind::Sampler, .name = {}, .binding = 2 } };
        for (uint32_t i = 0; i < shader.textureCount; ++i)
            props.slots.push_back({ .kind = Kind::Texture, .name = {}, .group = 1, .binding = i });
    } else {
#if defined(__EMSCRIPTEN__) || defined(ANDROID) || (defined(__APPLE__) && TARGET_OS_IOS)
        const std::string head = "#version 300 es\nprecision highp float;\nprecision highp int;\n";
#else
        const std::string head = "#version 410\n";
#endif
        props.vertex = head + VERTEX_GLSL;
        props.fragment = head + FragmentGLSL(shader.textureCount);
    }
    shader.id = _shaders.CreateShader(props);
    for (const CanvasShaderSlot& slot : _shaders.GetSlots(shader.id)) {
        const std::string& name = slot.name;
        shader.valueKinds.push_back(
            name == "uProjection" ? 0
            : name == "uAxes"     ? 1
            : name == "uOrigin"   ? 2
            : name == "uColor"    ? 3
                                  : 4
        );
    }
    return shader;
}

void Scene2D::UploadPart(uint32_t buffer, Ranges& ranges, const void* data, size_t stride) {
    if (ranges.empty()) return;
    // More than a few calls cost more than what lies in between.
    constexpr size_t MANY = 32;
    if (ranges.size() > MANY) {
        uint32_t first = NONE;
        uint32_t end = 0;
        for (const auto& [from, to] : ranges) {
            first = std::min(first, from);
            end = std::max(end, to);
        }
        ranges.assign(1, { first, end });
    }
    for (const auto& [first, end] : ranges) {
        _shaders.UpdateBufferPart(
            buffer, first * stride, static_cast<const uint8_t*>(data) + first * stride, (end - first) * stride
        );
    }
    ranges.clear();
}

void Scene2D::Upload(Tree& tree) {
    if (!tree.indexBuffer) {
        tree.positionBuffer = _shaders.CreateBuffer(false);
        tree.paintBuffer = _shaders.CreateBuffer(false);
        tree.indexBuffer = _shaders.CreateBuffer(true);
    }
    if (tree.hasNewIndices) {
        tree.hasNewIndices = false;
        _shaders.UpdateBuffer(tree.indexBuffer, tree.indices.data(), tree.indices.size() * sizeof(uint32_t));
        _shaders.UpdateBuffer(tree.positionBuffer, tree.positions.data(), tree.positions.size() * sizeof(glm::vec2));
        _shaders.UpdateBuffer(tree.paintBuffer, tree.paints.data(), tree.paints.size() * sizeof(Paint));
        tree.movedRanges.clear();
        tree.paintedRanges.clear();
        return;
    }
    UploadPart(tree.positionBuffer, tree.movedRanges, tree.positions.data(), sizeof(glm::vec2));
    UploadPart(tree.paintBuffer, tree.paintedRanges, tree.paints.data(), sizeof(Paint));
}

void Scene2D::UploadGeometry(Scene2DGeometry& geometry) {
    if (!geometry.indexBuffer) {
        geometry.positionBuffer = _shaders.CreateBuffer(false);
        geometry.paintBuffer = _shaders.CreateBuffer(false);
        geometry.indexBuffer = _shaders.CreateBuffer(true);
    }
    if (geometry.uploaded == geometry.version) return;
    geometry.uploaded = geometry.version;
    std::vector<Paint> paints(geometry.uvs.size());
    for (size_t i = 0; i < paints.size(); ++i)
        paints[i] = { geometry.uvs[i], 0xffffffffu, NO_TEXTURE, 0, 0 };
    for (const Scene2DGeometry::Part& part : geometry.parts) {
        if (part.vertexCount < LARGE_PART || part.slot == NO_SLOT) continue;
        for (uint32_t k = part.firstVertex; k < part.firstVertex + part.vertexCount; ++k)
            paints[k].texture = 0;
    }
    const auto& positions = geometry.positions;
    const auto& indices = geometry.indices;
    _shaders.UpdateBuffer(geometry.positionBuffer, positions.data(), positions.size() * sizeof(glm::vec2));
    _shaders.UpdateBuffer(geometry.paintBuffer, paints.data(), paints.size() * sizeof(Paint));
    _shaders.UpdateBuffer(geometry.indexBuffer, indices.data(), indices.size() * sizeof(uint32_t));
}

void Scene2D::Draw(BatchRenderer2D& renderer, uint32_t root, uint32_t run, const Placement& placement) {
    auto it = _trees.find(root);
    if (it == _trees.end() || run >= it->second.runs.size()) return;
    Tree& tree = it->second;
    const Run& range = tree.runs[run];
    if (range.firstBatch == range.endBatch) return;
    Upload(tree);

    const bool isWebGPU = GfxFactory::GetBackend() == GfxBackend::WebGPU;
    auto push = [this](const glm::vec4& v) {
        uint32_t words[4];
        std::memcpy(words, &v[0], sizeof(words));
        _draw.values.insert(_draw.values.end(), words, words + 4);
    };
    auto describe =
        [&](CanvasAttribute& a, uint32_t location, CanvasAttributeFormat format, size_t offset, size_t stride) {
            a.location = location;
            a.format = format;
            a.stride = static_cast<uint32_t>(stride);
            a.offset = static_cast<uint32_t>(offset);
        };
    _draw.attributes.resize(4);
    describe(_draw.attributes[0], 0, CanvasAttributeFormat::Float32x2, 0, sizeof(glm::vec2));
    describe(_draw.attributes[1], 1, CanvasAttributeFormat::Float32x2, offsetof(Paint, uv), sizeof(Paint));
    describe(_draw.attributes[2], 2, CanvasAttributeFormat::Unorm8x4, offsetof(Paint, color), sizeof(Paint));
    describe(_draw.attributes[3], 3, CanvasAttributeFormat::Uint8x4, offsetof(Paint, texture), sizeof(Paint));

    for (uint32_t i = range.firstBatch; i < range.endBatch; ++i) {
        const Batch& batch = tree.batches[i];
        const BatchShader& shader = ShaderFor(batch.textureCount);
        _draw.shader = shader.id;
        glm::vec2 xAxis = placement.xAxis;
        glm::vec2 yAxis = placement.yAxis;
        glm::vec2 origin = placement.origin;
        glm::vec4 color = placement.color;
        uint32_t positionBuffer = tree.positionBuffer;
        uint32_t paintBuffer = tree.paintBuffer;
        _draw.indexBuffer = tree.indexBuffer;
        if (batch.largeNode != NONE) {
            auto geometry = _geometries.find(tree.layouts[batch.largeNode].content);
            if (geometry == _geometries.end()) continue;
            UploadGeometry(geometry->second);
            positionBuffer = geometry->second.positionBuffer;
            paintBuffer = geometry->second.paintBuffer;
            _draw.indexBuffer = geometry->second.indexBuffer;
            const Placed& p = tree.placed[batch.largeNode];
            auto turned = [&](double x, double y) {
                return glm::vec2(
                    placement.xAxis.x * x + placement.yAxis.x * y, placement.xAxis.y * x + placement.yAxis.y * y
                );
            };
            xAxis = turned(p.a, p.b);
            yAxis = turned(p.c, p.d);
            origin += turned(p.tx, p.ty);
            const uint32_t own = ColorOf(p, geometry->second.parts[batch.largePart]);
            const float alpha = static_cast<float>(own >> 24u) / 255.0f;
            color *= glm::vec4(glm::vec3(own & 0xffu, own >> 8u & 0xffu, own >> 16u & 0xffu) / 255.0f * alpha, alpha);
        }
        for (CanvasAttribute& attribute : _draw.attributes)
            attribute.buffer = attribute.location == 0 ? positionBuffer : paintBuffer;
        _draw.first = batch.firstIndex;
        _draw.count = batch.indexCount;

        uint32_t nearest = 0;
        std::array<uint32_t, MAX_TEXTURES> textures{};
        for (uint32_t k = 0; k < batch.textureCount; ++k) {
            textures[k] = TextureOf(batch.slots[k]);
            if (_columns.textures[batch.slots[k]] & Columns::IS_NEAREST) nearest |= 1u << k;
        }
        const glm::vec4 projection(placement.projectionScale, placement.projectionOffset);
        const glm::vec4 axes(xAxis, yAxis);
        const glm::vec4 rest(origin, static_cast<float>(nearest), 0.0f);
        _draw.values.clear();
        if (isWebGPU) {
            _draw.values.push_back(64);
            for (const glm::vec4& v : { projection, axes, rest, color })
                push(v);
            _draw.values.push_back(0);
            _draw.values.push_back(SAMPLE_NEAREST);
            _draw.values.insert(_draw.values.end(), textures.begin(), textures.begin() + shader.textureCount);
        } else {
            const std::array<glm::vec4, 4> values = { projection, axes, rest, color };
            uint32_t next = 0;
            for (uint32_t kind : shader.valueKinds) {
                if (kind < 4) {
                    push(values[kind]);
                    continue;
                }
                _draw.values.push_back(textures[next]);
                _draw.values.push_back(nearest >> next & 1u ? SAMPLE_NEAREST : 0u);
                ++next;
            }
        }
        renderer.SetBlendMode(static_cast<BlendMode>(batch.blend));
        renderer.DrawShader(_draw);
    }
}
