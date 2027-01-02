#pragma once

#include <array>
#include <cstdint>
#include <glm/glm.hpp>
#include <memory>
#include <vector>

// Forward declarations
class ShaderProgram;
class CanvasShaders;
struct CanvasShaderDraw;

// Blend modes for 2D rendering
enum class BlendMode {
    None,// No blending
    Alpha,// Standard alpha blending (SRC_ALPHA, ONE_MINUS_SRC_ALPHA)
    Additive,// Additive blending (SRC_ALPHA, ONE)
    Multiply,// Multiply blending (DST_COLOR, ZERO)
    Screen,// Screen blending (ONE, ONE_MINUS_SRC_COLOR)
    Premultiplied,// Premultiplied alpha (ONE, ONE_MINUS_SRC_ALPHA)
    // Additive and Multiply for colours already multiplied by their alpha.
    PremultipliedAdditive,// (ONE, ONE)
    PremultipliedMultiply,// (DST_COLOR, ONE_MINUS_SRC_ALPHA)
    Erase,// Takes away what is there (ZERO, ONE_MINUS_SRC_ALPHA)
    Min,// The smaller of the two, channel by channel
    Max,// The larger
};

// Where 2D drawing goes: into a texture from GfxFactory::CreateCanvasTexture, or,
// without one, to what the pass draws on.
struct CanvasTarget {
    uint32_t textureID = 0;
    // The rectangle, in the coordinates of what is drawn, that fills the used part
    // of the texture. Its top edge lands on the first row.
    glm::vec2 origin = glm::vec2(0.0f);
    glm::vec2 extent = glm::vec2(1.0f);
    glm::ivec2 size = glm::ivec2(1);// the used part, in pixels from the first row
    bool clear = false;// the whole texture, before drawing
    glm::vec4 clearColor = glm::vec4(0.0f);// multiplied by its alpha
};

// A copy of what is there so far, for a shader that mixes its colours with it.
struct CanvasCopy {
    uint32_t textureID = 0;// from GfxFactory::CreateCanvasTexture, with one sample
    // The part of the target to take, in pixels from its top left. It goes to the
    // top left of the texture; what lies outside the target becomes transparent.
    glm::ivec2 origin = glm::ivec2(0);
    glm::ivec2 size = glm::ivec2(0);
};

// What triangles do with the masks of the target. Each pixel of its stencil buffer
// counts the masks that let it through.
enum class CanvasMaskStep : uint8_t {
    Draw,// where the count is the reference
    Add,// one more, where it is the reference
    Remove,// one less, where it is the reference
    Restore,// back to the reference, where it is higher
};
struct CanvasMaskState {
    CanvasMaskStep step = CanvasMaskStep::Draw;
    uint32_t reference = 0;

    bool operator==(const CanvasMaskState&) const = default;
};

struct BatchVertex {
    glm::vec3 position;
    glm::vec4 color;
    glm::vec2 uv;
    float texIndex = 0.0f;
    float entityID;// For picking or other identification
};

struct BatchDrawCommand {
    std::vector<BatchVertex> vertices;
    std::vector<uint32_t> indices;
    uint32_t textureID = 0;
    glm::mat4 transform = glm::mat4(1.0f);
    // Blend mode captured at Flush()/DrainToCommands() time so the WebGPU
    // canvas pass can pick the right pipeline variant per command. The GL
    // path applies blend via glBlendFunc state; on WebGPU the whole state
    // lives in the pipeline object, so it has to travel with the command.
    BlendMode blendMode = BlendMode::Alpha;
    CanvasMaskState mask;
    // Set on commands that are not triangles: go on with another target, copy what
    // is on this one, or draw with a shader of the game's own.
    std::shared_ptr<const CanvasTarget> target;
    std::shared_ptr<const CanvasCopy> copy;
    std::shared_ptr<const CanvasShaderDraw> shader;
};

struct BatchStats {
    uint32_t drawCalls = 0;
    uint32_t quadCount = 0;
    uint32_t lineCount = 0;
    uint32_t circleCount = 0;
    uint32_t triangleCount = 0;
};

// Forward declarations for friend classes
class CanvasPass;
class WorldCanvasPass;
class UIPass;
class Renderer;

class BatchRenderer2D {
public:
    BatchRenderer2D();
    ~BatchRenderer2D();

    void Init();
    void Shutdown();

    // Ends the current batch and starts an empty one (use when changing blend
    // mode mid-pass, etc.). On WebGPU the batch is kept for DrainToCommands().
    void Flush();

    // Blend mode control
    void SetBlendMode(BlendMode mode);
    BlendMode GetBlendMode() const;

    // Draws into a texture from here on, until ResetTarget() goes back to what the
    // pass draws on. Everything stays in the order it was called in, so a texture
    // can be drawn into and used right after.
    void SetTarget(const CanvasTarget& target);
    void ResetTarget();
    // Takes a copy of what has been drawn up to here, the 3D world behind it
    // included. Works in textures and for what is drawn on the screen itself (the
    // UI layers); anywhere else the copy is transparent.
    void CopyTarget(const CanvasCopy& copy);

    // From here on, only what lies under these triangles is drawn, or only what does
    // not; within the masks that are there already. Each target has masks of its own.
    // They work where CopyTarget() does, and cut nothing anywhere else.
    void PushMask(const std::vector<BatchVertex>& vertices, const std::vector<uint32_t>& indices, bool isInverse);
    void PopMask();

    // Shaders and vertex buffers of the game's own.
    CanvasShaders& GetShaders();
    // Draws with one of them, in the current blend mode and target. The shader
    // works out its positions itself: nothing is transformed for it.
    void DrawShader(const CanvasShaderDraw& draw);

    // Primitives
    void DrawQuad(const glm::vec2& position, const glm::vec2& size, const glm::vec4& color);
    void DrawQuad(
        const glm::vec2& position, const glm::vec2& size, uint32_t textureID, const glm::vec4& color = glm::vec4(1.0f)
    );
    void DrawQuad(const glm::vec3& position, const glm::vec2& size, const glm::vec4& color);
    void DrawQuad(
        const glm::vec3& position, const glm::vec2& size, uint32_t textureID, const glm::vec4& color = glm::vec4(1.0f)
    );

    // Rotated Primitives
    void DrawRotatedQuad(const glm::vec2& position, const glm::vec2& size, float rotation, const glm::vec4& color);
    void DrawRotatedQuad(
        const glm::vec2& position,
        const glm::vec2& size,
        float rotation,
        uint32_t textureID,
        const glm::vec4& color = glm::vec4(1.0f)
    );
    void DrawRotatedQuad(const glm::vec3& position, const glm::vec2& size, float rotation, const glm::vec4& color);
    void DrawRotatedQuad(
        const glm::vec3& position,
        const glm::vec2& size,
        float rotation,
        uint32_t textureID,
        const glm::vec4& color = glm::vec4(1.0f)
    );

    // Advanced
    void DrawQuad(const glm::mat4& transform, const glm::vec4& color, int entityID = -1);
    void DrawQuad(
        const glm::mat4& transform, uint32_t textureID, const glm::vec4& color = glm::vec4(1.0f), int entityID = -1
    );

    // With UVs (for spritesheets)
    void DrawQuad(
        const glm::mat4& transform,
        uint32_t textureID,
        const glm::vec2* texCoords,
        const glm::vec4& color = glm::vec4(1.0f),
        int entityID = -1
    );

    // ===== Shape Drawing API =====

    // Lines
    void DrawLine(const glm::vec2& p0, const glm::vec2& p1, const glm::vec4& color, float thickness = 1.0f);
    void DrawLine(const glm::vec3& p0, const glm::vec3& p1, const glm::vec4& color, float thickness = 1.0f);

    // Circles
    void DrawCircle(const glm::vec2& center, float radius, const glm::vec4& color, int segments = 32);
    void DrawCircleFilled(const glm::vec2& center, float radius, const glm::vec4& color, int segments = 32);
    void DrawCircle(const glm::vec3& center, float radius, const glm::vec4& color, int segments = 32);
    void DrawCircleFilled(const glm::vec3& center, float radius, const glm::vec4& color, int segments = 32);

    // Triangles
    void DrawTriangle(const glm::vec2& p0, const glm::vec2& p1, const glm::vec2& p2, const glm::vec4& color);
    void DrawTriangleFilled(const glm::vec2& p0, const glm::vec2& p1, const glm::vec2& p2, const glm::vec4& color);
    void DrawTriangle(const glm::vec3& p0, const glm::vec3& p1, const glm::vec3& p2, const glm::vec4& color);
    void DrawTriangleFilled(const glm::vec3& p0, const glm::vec3& p1, const glm::vec3& p2, const glm::vec4& color);

    // Polygons (convex)
    void DrawPolygon(const std::vector<glm::vec2>& vertices, const glm::vec4& color, float thickness = 1.0f);
    void DrawPolygonFilled(const std::vector<glm::vec2>& vertices, const glm::vec4& color);
    void DrawPolygon(const std::vector<glm::vec3>& vertices, const glm::vec4& color, float thickness = 1.0f);
    void DrawPolygonFilled(const std::vector<glm::vec3>& vertices, const glm::vec4& color);

    // Rectangles (outline)
    void DrawRect(const glm::vec2& position, const glm::vec2& size, const glm::vec4& color, float thickness = 1.0f);
    void DrawRect(const glm::vec3& position, const glm::vec2& size, const glm::vec4& color, float thickness = 1.0f);

    // Arbitrary Geometry (for RmlUi)
    void DrawGeometry(
        const std::vector<BatchVertex>& vertices,
        const std::vector<uint32_t>& indices,
        uint32_t textureID,
        const glm::mat4& transform
    );


    BatchStats GetStats();
    void ResetStats();

    // Drain the current CPU vertex/index buffer into backend-agnostic BatchDrawCommands
    // without executing any GL calls, in the order the geometry was drawn. Resets the buffer.
    // Used by the WebGPU CanvasPass to collect drawable geometry without GL side-effects.
    std::vector<BatchDrawCommand> DrainToCommands();

private:
    // What the pass draws on (OpenGL).
    struct Output {
        uint32_t framebuffer = 0;
        glm::ivec2 size = glm::ivec2(0);
        // The screen: it can be copied, and its depth buffer is free to use.
        bool isScreen = false;
        // Everything drawn is tested against the depth of the 3D world.
        bool testsDepth = false;
    };

    // Called by RenderPasses only (friend classes)
    void BeginBatch(const glm::mat4& viewProj, const Output& output, BlendMode blendMode = BlendMode::Alpha);
    void EndBatch();
    // WebGPU: the same, when what is drawn is taken with DrainToCommands().
    void BeginCommands(const glm::mat4& viewProj);
    // Finishes what is being drawn on, before something else is.
    void LeaveTarget();
    // OpenGL: back to the shader of the batches, after DrawShader().
    void LeaveShaders();
    void UseBlendMode();// OpenGL
    void UseMask(CanvasMaskState state);
    // Draws over the whole target.
    void DrawCover();
    // OpenGL: has an empty depth and stencil buffer ready the first time it is called for a target.
    void PrepareDepth();
    // OpenGL: what the flags of a draw ask for, or afterwards, what it was before.
    void UseDrawState(const CanvasShaderDraw& draw, bool isOn);

    void StartBatch();
    // Ends the batch if this much more does not fit in it.
    void Reserve(size_t vertexCount, size_t indexCount);
    // Moves the staged geometry into the commands DrainToCommands() returns.
    void CloseBatch();

    struct Renderer2DData;
    std::unique_ptr<Renderer2DData> m_Data;

    // Allow render passes to call BeginBatch/EndBatch
    friend class CanvasPass;
    friend class WorldCanvasPass;
    friend class UIPass;
    friend class Renderer;
};
