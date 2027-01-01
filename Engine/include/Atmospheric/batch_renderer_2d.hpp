#pragma once

#include <array>
#include <cstdint>
#include <glm/glm.hpp>
#include <memory>
#include <vector>

// Forward declarations
class ShaderProgram;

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
    // Called by RenderPasses only (friend classes)
    void BeginBatch(const glm::mat4& viewProj, BlendMode blendMode = BlendMode::Alpha);
    void EndBatch();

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
};
