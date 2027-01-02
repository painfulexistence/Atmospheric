#pragma once
#include "batch_renderer_2d.hpp"
#include "buffer.hpp"
#include <cstddef>
#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
#include "gpu_pipeline.hpp"
#endif

// What a number, vector or matrix of a shader is made of.
enum class CanvasValueType : uint32_t {
    Float,
    Vec2,
    Vec3,
    Vec4,
    Int,
    IVec2,
    IVec3,
    IVec4,
    UInt,
    UVec2,
    UVec3,
    UVec4,
    Mat2,
    Mat3,
    Mat4,
};

// How a texture is read. Bits, so that they fit in one word.
enum CanvasSampling : uint32_t {
    SAMPLE_NEAREST = 1u << 0u,
    SAMPLE_REPEAT_U = 1u << 1u,
    SAMPLE_REPEAT_V = 1u << 2u,
    SAMPLE_MIRROR_U = 1u << 3u,
    SAMPLE_MIRROR_V = 1u << 4u,
};

// One thing a shader has to be given for every draw.
struct CanvasShaderSlot {
    enum class Kind : uint32_t {
        Value,// OpenGL: a uniform. Words: its components, matrices by column
        Block,// A uniform buffer. Words: size in bytes, then the contents
        Texture,// Words: texture id, and on OpenGL its CanvasSampling
        Sampler,// WebGPU. Words: CanvasSampling
        Storage,// WebGPU: a buffer to read from. Words: its id, offset and size in bytes
    };
    Kind kind = Kind::Value;
    std::string name;// OpenGL
    CanvasValueType type = CanvasValueType::Float;// Value
    uint32_t count = 1;// Value: length of the array. Block, on OpenGL: its bytes
    uint32_t group = 0;// WebGPU
    uint32_t binding = 0;// WebGPU
};

struct CanvasShaderProps {
    std::string vertex;// GLSL with its #version, or WGSL
    std::string fragment;
    std::string vertexEntry = "main";// WGSL
    std::string fragmentEntry = "main";// WGSL
    // WebGPU only: on OpenGL the compiled program says what it needs.
    std::vector<CanvasShaderSlot> slots;
};

enum class CanvasAttributeFormat : uint32_t {
    Float32,
    Float32x2,
    Float32x3,
    Float32x4,
    Sint32,
    Sint32x2,
    Sint32x3,
    Sint32x4,
    Uint32,
    Uint32x2,
    Uint32x3,
    Uint32x4,
    Unorm8x4,
    Snorm8x4,
    Uint8x4,
    Unorm16x2,
    Unorm16x4,
    Float16x2,
    Float16x4,
};

struct CanvasAttribute {
    uint32_t location = 0;
    uint32_t buffer = 0;// from CanvasShaders::CreateBuffer
    CanvasAttributeFormat format = CanvasAttributeFormat::Float32x2;
    uint32_t stride = 0;
    uint32_t offset = 0;
    bool perInstance = false;

    bool operator==(const CanvasAttribute&) const = default;
};

// How a draw meets the depth buffer, and which triangles it leaves out. The depth
// buffer is there from the first draw that tests it, and is cleared with its target.
enum CanvasDrawFlags : uint32_t {
    DRAW_TEST_DEPTH = 1u << 0u,// only what is nearer than what is there
    DRAW_WRITE_DEPTH = 1u << 1u,// with DRAW_TEST_DEPTH
    DRAW_CULL_BACK = 1u << 2u,// leaves out triangles seen from behind
    DRAW_CLOCKWISE_FRONT = 1u << 3u,// what the front is; counter-clockwise without
};

// One draw with a shader of the game's own.
struct CanvasShaderDraw {
    uint32_t shader = 0;
    PrimitiveTopology topology = PrimitiveTopology::Triangles;
    uint32_t indexBuffer = 0;// 0: the vertices in order
    bool wideIndices = true;// 32 bits each, or 16
    uint32_t first = 0;
    uint32_t count = 0;// of indices, or of vertices
    uint32_t instances = 1;
    uint32_t flags = 0;// CanvasDrawFlags
    int32_t depthBias = 0;// pushes it away, in the smallest steps of the depth buffer
    std::vector<CanvasAttribute> attributes;
    // The words of every slot of the shader, one slot after the other.
    std::vector<uint32_t> values;
};

// The shaders and vertex buffers that 2D drawing brings along, and the draws made
// with them. Reached through BatchRenderer2D: GetShaders() to make them,
// DrawShader() to draw in turn with everything else.
class CanvasShaders {
public:
    CanvasShaders() = default;
    ~CanvasShaders();
    CanvasShaders(const CanvasShaders&) = delete;
    CanvasShaders& operator=(const CanvasShaders&) = delete;

    // 0 when it does not compile; the log says why.
    uint32_t CreateShader(const CanvasShaderProps& props);
    void DestroyShader(uint32_t id);
    // What CanvasShaderDraw::values must hold, in this order.
    const std::vector<CanvasShaderSlot>& GetSlots(uint32_t id) const;
    // OpenGL: the vertex inputs of a shader and their locations.
    const std::vector<std::pair<std::string, uint32_t>>& GetAttributes(uint32_t id) const;

    // For vertices, and on WebGPU for storage too; or for indices.
    uint32_t CreateBuffer(bool forIndices);
    void UpdateBuffer(uint32_t id, const void* data, size_t bytes);
    // Replaces some of what UpdateBuffer put there. Offset and size are multiples of 4.
    void UpdateBufferPart(uint32_t id, size_t offset, const void* data, size_t bytes);
    void DestroyBuffer(uint32_t id);

    void Shutdown();

private:
    friend class BatchRenderer2D;
    // OpenGL: draws at once, with the blend state as it is. What the draw set up stays
    // for the next one, so call Leave() before anything else uses OpenGL.
    void Draw(const CanvasShaderDraw& draw);
    // False when there was nothing to clean up.
    bool Leave();

    struct Shader {
        std::vector<CanvasShaderSlot> slots;
        std::vector<std::pair<std::string, uint32_t>> attributes;
        uint32_t program = 0;// OpenGL
        std::vector<int32_t> locations;// OpenGL: of each slot
        // OpenGL: what each slot was last given; for textures, the unit.
        std::vector<std::vector<uint32_t>> given;
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
        WGPUShaderModule vertexModule = nullptr;
        WGPUShaderModule fragmentModule = nullptr;
        std::string vertexEntry;
        std::string fragmentEntry;
        std::vector<WGPUBindGroupLayout> groups;
        WGPUPipelineLayout layout = nullptr;
        std::unordered_map<std::string, WGPURenderPipeline> pipelines;
#endif
    };

    struct VertexBuffer {
        uint32_t native = 0;// OpenGL
        uint32_t target = 0;// OpenGL
        size_t bytes = 0;
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
        WGPUBuffer buffer = nullptr;
        bool forIndices = false;
#endif
    };

    bool CheckValues(const Shader& shader, const CanvasShaderDraw& draw) const;
    void Release(Shader& shader);
    uint32_t GetFallbackTexture();
    uint32_t GetSampler(uint32_t sampling);

    std::unordered_map<uint32_t, Shader> _shaders;
    std::unordered_map<uint32_t, VertexBuffer> _buffers;
    std::unordered_map<uint32_t, uint32_t> _samplers;// OpenGL, by CanvasSampling
    std::vector<uint32_t> _blocks;// OpenGL: a uniform buffer for each binding point
    uint32_t _nextId = 1;
    uint32_t _vertexArray = 0;// OpenGL
    // OpenGL: what the last draw left set up. Changing it costs more than drawing.
    struct Kept {
        uint32_t shader = 0;
        struct Unit {
            uint32_t texture = 0;
            uint32_t sampler = 0;
        };
        std::vector<Unit> units;
        std::vector<CanvasAttribute> attributes;
        uint32_t indexBuffer = 0;
    };
    Kept _kept;
    uint32_t _fallbackTexture = 0;// transparent, for a texture that is gone

#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
public:
    // What a render pass draws to, as its pipelines have to declare it.
    struct PassFormat {
        WGPUTextureFormat color = WGPUTextureFormat_RGBA8Unorm;
        uint32_t samples = 1;
        WGPUTextureFormat depth = WGPUTextureFormat_Undefined;// none
        // For what does not ask for a test of its own.
        WGPUCompareFunction depthCompare = WGPUCompareFunction_Always;

        bool operator==(const PassFormat&) const = default;
        bool HasStencil() const {
            return depth == WGPUTextureFormat_Depth24PlusStencil8;
        }
    };

    // Appends the uniform buffers of a draw to `staging`; the result goes to Record.
    uint32_t StageBlocks(const CanvasShaderDraw& draw, std::vector<uint8_t>& staging);
    void Record(
        WGPURenderPassEncoder pass,
        const PassFormat& format,
        const CanvasShaderDraw& draw,
        BlendMode blendMode,
        WGPUBuffer uniforms,
        uint32_t firstBlock
    );
    // Record() counts on what it set up for the draw before. Call this after anything
    // else was set on the pass, and for a new one.
    void ForgetRecorded() {
        _recorded.reset();
    }
    // Call before the draws of a pass are recorded: lets go of bind groups that were not used lately.
    void DropOldGroups();

private:
    struct Recorded {
        CanvasShaderDraw draw;// without its values
        PassFormat format;
        BlendMode blendMode;
        std::vector<WGPUBindGroup> groups;
    };
    std::optional<Recorded> _recorded;
    // Bind groups by their layout and everything in them. That is kept alive with them,
    // so that nothing else gets the same address.
    struct KnownGroup {
        WGPUBindGroup group = nullptr;
        WGPUBindGroupLayout layout = nullptr;
        std::vector<WGPUTexture> textures;
        std::vector<WGPUBuffer> buffers;
        uint32_t lastUsed = 0;
    };
    static void Release(const KnownGroup& known);
    std::map<std::vector<uint64_t>, KnownGroup> _groups;
    uint32_t _pass = 0;
    uint32_t _lastBlocks = 0;// where StageBlocks put the ones before, and their size
    uint32_t _lastBlocksSize = 0;

    // Attributes that come out of the same buffer in the same steps.
    struct Stream {
        uint32_t buffer;
        uint32_t base;
        uint32_t stride;
        bool perInstance;
        std::vector<WGPUVertexAttribute> attributes;
    };
    WGPUBindGroup GetGroup(const std::vector<uint64_t>& key);
    static std::vector<Stream> StreamsOf(const CanvasShaderDraw& draw);
    WGPURenderPipeline GetPipeline(
        Shader& shader,
        const PassFormat& format,
        const CanvasShaderDraw& draw,
        const std::vector<Stream>& streams,
        BlendMode blendMode
    );
    WGPUSampler GetGpuSampler(uint32_t sampling);
    std::unordered_map<uint32_t, WGPUSampler> _gpuSamplers;
#endif
};
