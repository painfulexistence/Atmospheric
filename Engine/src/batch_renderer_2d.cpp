#include "batch_renderer_2d.hpp"
#include "asset_manager.hpp"
#include "batch_geometry.hpp"
#include "canvas_shader.hpp"
#include "console_subsystem.hpp"
#include "gfx_factory.hpp"
#include "globals.hpp"// provides glad on native, GLES3/gl3.h on Emscripten
#include "shader.hpp"
#include <algorithm>
#include <array>
#include <fmt/format.h>
#include <glm/gtc/matrix_transform.hpp>
#include <optional>
#include <unordered_map>
#include <utility>

struct BatchRenderer2D::Renderer2DData {
    static const uint32_t gmaxQuads = 20000;
    static const uint32_t gmaxVertices = gmaxQuads * 4;
    static const uint32_t gmaxIndices = gmaxQuads * 6;
    static const uint32_t gmaxTextureSlots = 16;// Reduced to 16 to fit common OpenGL limits on macOS

    GLuint quadVao = 0;
    GLuint quadVbo = 0;
    GLuint quadIbo = 0;

    GLuint whiteTexture = 0;
    uint32_t whiteTextureSlot = 0;

    uint32_t quadIndexCount = 0;
    // Base owns the CPU-side staging array; Ptr is the write cursor into it.
    std::unique_ptr<BatchVertex[]> quadVertexBufferBase;
    BatchVertex* quadVertexBufferPtr = nullptr;

    std::unique_ptr<uint32_t[]> quadIndexBufferBase;
    uint32_t* quadIndexBufferPtr = nullptr;

    std::array<uint32_t, gmaxTextureSlots> textureSlots;
    uint32_t textureSlotIndex = 1;// 0 = white texture

    glm::vec4 quadVertexPositions[4];
    glm::vec2 quadTexCoords[4];// Default UVs

    BatchStats stats;

    ShaderProgram* textureShader = nullptr;

    // Blend mode state
    BlendMode currentBlendMode = BlendMode::Alpha;

    // WebGPU only: batches closed since the last DrainToCommands().
    std::vector<BatchDrawCommand> closedCommands;

    // What the pass draws on, to come back to from a texture.
    glm::mat4 passProjection = glm::mat4(1.0f);
    Output passOutput;
    bool isInTexture = false;
    CanvasTarget target;// while isInTexture
    bool isScreenDepthReady = false;
    CanvasMaskState mask;
    std::unordered_map<uint32_t, uint32_t> maskCounts;// by texture; 0 is the output
    std::optional<BlendMode> appliedBlendMode;// OpenGL
    TextureHandle copyTexture;// holds a copy of the screen while it is turned over
    glm::ivec2 copySize = glm::ivec2(0);

    CanvasShaders shaders;
};

// Every glGetError waits for the GPU process in a browser, which costs far more
// than the draw it checks, so these checks are for debug builds only (the same
// switch as AE_GL_PROBE in renderer.cpp).
static void CheckBatchErrors([[maybe_unused]] const char* where) {
#ifdef AE_GL_DEBUG_PROBES
    GLenum err;
    while ((err = glGetError()) != GL_NO_ERROR) {
        ConsoleSubsystem::Get()->Error(fmt::format("BatchRenderer2D::{}: {}", where, err));
    }
#endif
}

// The blend states of gpu_pipeline.cpp: keep them in step.
static void ApplyBlendMode(BlendMode mode) {
    if (mode == BlendMode::None) {
        glDisable(GL_BLEND);
        return;
    }
    glEnable(GL_BLEND);
    glBlendEquation(mode == BlendMode::Min ? GL_MIN : mode == BlendMode::Max ? GL_MAX : GL_FUNC_ADD);
    switch (mode) {
    case BlendMode::Additive:
        glBlendFunc(GL_SRC_ALPHA, GL_ONE);
        break;
    case BlendMode::Multiply:
        glBlendFunc(GL_DST_COLOR, GL_ZERO);
        break;
    case BlendMode::Screen:
        glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_COLOR);
        break;
    case BlendMode::Premultiplied:
        glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
        break;
    case BlendMode::PremultipliedAdditive:
        glBlendFunc(GL_ONE, GL_ONE);
        break;
    case BlendMode::PremultipliedMultiply:
        glBlendFuncSeparate(GL_DST_COLOR, GL_ONE_MINUS_SRC_ALPHA, GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
        break;
    case BlendMode::Erase:
        glBlendFunc(GL_ZERO, GL_ONE_MINUS_SRC_ALPHA);
        break;
    case BlendMode::Min:
    case BlendMode::Max:
        glBlendFunc(GL_ONE, GL_ONE);
        break;
    default:
        glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
        break;
    }
}

BatchRenderer2D::BatchRenderer2D() {
    m_Data = std::make_unique<Renderer2DData>();
}

BatchRenderer2D::~BatchRenderer2D() {
    Shutdown();
}

void BatchRenderer2D::Init() {
    // CPU-side staging is needed by both backends: under WebGPU the batcher
    // runs in CPU-only mode (StartBatch/DrawGeometry/DrainToCommands feed
    // GPUCanvasPass) and must not touch GL — no context exists.
    m_Data->quadVertexBufferBase = std::make_unique<BatchVertex[]>(m_Data->gmaxVertices);
    m_Data->quadIndexBufferBase = std::make_unique<uint32_t[]>(m_Data->gmaxIndices);
    StartBatch();

    m_Data->quadVertexPositions[0] = { -0.5f, -0.5f, 0.0f, 1.0f };
    m_Data->quadVertexPositions[1] = { 0.5f, -0.5f, 0.0f, 1.0f };
    m_Data->quadVertexPositions[2] = { 0.5f, 0.5f, 0.0f, 1.0f };
    m_Data->quadVertexPositions[3] = { -0.5f, 0.5f, 0.0f, 1.0f };

    m_Data->quadTexCoords[0] = { 0.0f, 0.0f };
    m_Data->quadTexCoords[1] = { 1.0f, 0.0f };
    m_Data->quadTexCoords[2] = { 1.0f, 1.0f };
    m_Data->quadTexCoords[3] = { 0.0f, 1.0f };

    if (GfxFactory::GetBackend() == GfxBackend::WebGPU) {
        // Slot 0 stays 0 — DrainToCommands maps it to textureID 0, which
        // GPUCanvasPass treats as the solid-color/white sentinel.
        m_Data->textureSlots[0] = 0;
        return;
    }

    glGenVertexArrays(1, &m_Data->quadVao);
    glBindVertexArray(m_Data->quadVao);

    glGenBuffers(1, &m_Data->quadVbo);
    glBindBuffer(GL_ARRAY_BUFFER, m_Data->quadVbo);
    glBufferData(GL_ARRAY_BUFFER, m_Data->gmaxVertices * sizeof(BatchVertex), nullptr, GL_DYNAMIC_DRAW);

    glEnableVertexAttribArray(0);
    glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, sizeof(BatchVertex), (const void*)offsetof(BatchVertex, position));

    glEnableVertexAttribArray(1);
    glVertexAttribPointer(1, 4, GL_FLOAT, GL_FALSE, sizeof(BatchVertex), (const void*)offsetof(BatchVertex, color));

    glEnableVertexAttribArray(2);
    glVertexAttribPointer(2, 2, GL_FLOAT, GL_FALSE, sizeof(BatchVertex), (const void*)offsetof(BatchVertex, uv));

    glEnableVertexAttribArray(3);
    glVertexAttribPointer(3, 1, GL_FLOAT, GL_FALSE, sizeof(BatchVertex), (const void*)offsetof(BatchVertex, texIndex));

    glEnableVertexAttribArray(4);
    glVertexAttribPointer(4, 1, GL_FLOAT, GL_FALSE, sizeof(BatchVertex), (const void*)offsetof(BatchVertex, entityID));

    glGenBuffers(1, &m_Data->quadIbo);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, m_Data->quadIbo);
    glBufferData(GL_ELEMENT_ARRAY_BUFFER, m_Data->gmaxIndices * sizeof(uint32_t), nullptr, GL_DYNAMIC_DRAW);

    // Create 1x1 white texture
    glGenTextures(1, &m_Data->whiteTexture);
    glBindTexture(GL_TEXTURE_2D, m_Data->whiteTexture);
    uint32_t whiteTextureData = 0xffffffff;
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, 1, 1, 0, GL_RGBA, GL_UNSIGNED_BYTE, &whiteTextureData);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);

    m_Data->textureSlots[0] = m_Data->whiteTexture;

    // Check shader
    try {
        auto shader = AssetManager::Get().GetShader("canvas");
        if (!shader) {
            ConsoleSubsystem::Get()->Error("BatchRenderer2D::Init: 'canvas' shader not found!");
        } else {
            ConsoleSubsystem::Get()->Info("BatchRenderer2D::Init: 'canvas' shader loaded successfully.");
        }
    } catch (const std::exception& e) {
        ConsoleSubsystem::Get()->Error(fmt::format("BatchRenderer2D::Init: Exception loading shader: {}", e.what()));
    }

    glBindVertexArray(0);// Unbind VAO to avoid state leakage
}

void BatchRenderer2D::Shutdown() {
    m_Data->shaders.Shutdown();
    if (m_Data->quadVao) {
        glDeleteVertexArrays(1, &m_Data->quadVao);
        m_Data->quadVao = 0;
    }
    if (m_Data->quadVbo) {
        glDeleteBuffers(1, &m_Data->quadVbo);
        m_Data->quadVbo = 0;
    }
    if (m_Data->quadIbo) {
        glDeleteBuffers(1, &m_Data->quadIbo);
        m_Data->quadIbo = 0;
    }
    if (m_Data->copySize.x) GfxFactory::ReleaseTexture(m_Data->copyTexture);
    m_Data->copySize = glm::ivec2(0);
    if (m_Data->whiteTexture) {
        glDeleteTextures(1, &m_Data->whiteTexture);
        m_Data->whiteTexture = 0;
    }

    m_Data->quadVertexBufferBase.reset();
    m_Data->quadIndexBufferBase.reset();
}

void BatchRenderer2D::BeginBatch(const glm::mat4& viewProj, const Output& output, BlendMode blendMode) {
    m_Data->passProjection = viewProj;
    m_Data->passOutput = output;
    m_Data->isScreenDepthReady = false;
    m_Data->maskCounts.clear();
    m_Data->appliedBlendMode.reset();
    m_Data->textureShader = AssetManager::Get().GetShader("canvas");// Or "batch_2d"
    m_Data->textureShader->Activate();

    CheckBatchErrors("BeginBatch (Activate)");

    m_Data->textureShader->SetUniform("Projection", viewProj);

    CheckBatchErrors("BeginBatch (SetUniform)");

    // Set blend mode
    SetBlendMode(blendMode);

    StartBatch();
}

void BatchRenderer2D::EndBatch() {
    ResetTarget();
    Flush();
    UseMask({});
    LeaveShaders();
    glBlendEquation(GL_FUNC_ADD);// the only mode the other passes know
}

void BatchRenderer2D::BeginCommands(const glm::mat4& viewProj) {
    m_Data->passProjection = viewProj;
    m_Data->maskCounts.clear();
    StartBatch();
}

void BatchRenderer2D::StartBatch() {
    m_Data->quadIndexCount = 0;
    m_Data->quadVertexBufferPtr = m_Data->quadVertexBufferBase.get();
    m_Data->quadIndexBufferPtr = m_Data->quadIndexBufferBase.get();
    m_Data->textureSlotIndex = 1;
}

void BatchRenderer2D::Flush() {
    if (m_Data->quadIndexCount == 0) return;
    // WebGPU: the batcher is CPU-only, so a batch that closes — staging full,
    // texture slots used up, blend mode changed — waits here as commands until
    // DrainToCommands() hands them over.
    if (GfxFactory::GetBackend() == GfxBackend::WebGPU) {
        CloseBatch();
        return;
    }

    LeaveShaders();
    // The element buffer binding belongs to the bound VAO: bind ours first, or
    // whatever VAO the caller left bound gets our index buffer.
    glBindVertexArray(m_Data->quadVao);

    auto dataSize =
        static_cast<uint32_t>((m_Data->quadVertexBufferPtr - m_Data->quadVertexBufferBase.get()) * sizeof(BatchVertex));
    glBindBuffer(GL_ARRAY_BUFFER, m_Data->quadVbo);
    glBufferSubData(GL_ARRAY_BUFFER, 0, dataSize, m_Data->quadVertexBufferBase.get());

    auto indexDataSize =
        static_cast<uint32_t>((m_Data->quadIndexBufferPtr - m_Data->quadIndexBufferBase.get()) * sizeof(uint32_t));
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, m_Data->quadIbo);
    glBufferSubData(GL_ELEMENT_ARRAY_BUFFER, 0, indexDataSize, m_Data->quadIndexBufferBase.get());

    UseBlendMode();

    // Bind textures
    for (uint32_t i = 0; i < m_Data->textureSlotIndex; i++) {
        glActiveTexture(GL_TEXTURE0 + i);
        glBindTexture(GL_TEXTURE_2D, m_Data->textureSlots[i]);
        // Update shader uniform if needed (if using individual uniforms)
        m_Data->textureShader->SetUniform(fmt::format("Textures[{}]", i), static_cast<int>(i));
    }

    glDrawElements(GL_TRIANGLES, m_Data->quadIndexCount, GL_UNSIGNED_INT, nullptr);
    glBindVertexArray(0);

    CheckBatchErrors("Flush");

    m_Data->stats.drawCalls++;
    StartBatch();
}

void BatchRenderer2D::Reserve(size_t vertexCount, size_t indexCount) {
    const auto usedVertices = static_cast<size_t>(m_Data->quadVertexBufferPtr - m_Data->quadVertexBufferBase.get());
    if (usedVertices + vertexCount > Renderer2DData::gmaxVertices
        || m_Data->quadIndexCount + indexCount > Renderer2DData::gmaxIndices) {
        Flush();
    }
}

void BatchRenderer2D::CloseBatch() {
    const size_t first = m_Data->closedCommands.size();
    AppendDrawCommands(
        m_Data->quadVertexBufferBase.get(),
        static_cast<uint32_t>(m_Data->quadVertexBufferPtr - m_Data->quadVertexBufferBase.get()),
        m_Data->quadIndexBufferBase.get(),
        m_Data->quadIndexCount,
        m_Data->textureSlots.data(),
        m_Data->textureSlotIndex,
        m_Data->currentBlendMode,
        m_Data->closedCommands
    );
    for (size_t i = first; i < m_Data->closedCommands.size(); ++i)
        m_Data->closedCommands[i].mask = m_Data->mask;
    StartBatch();
}

void BatchRenderer2D::DrawQuad(const glm::vec2& position, const glm::vec2& size, const glm::vec4& color) {
    DrawQuad({ position.x, position.y, 0.0f }, size, color);
}

void BatchRenderer2D::DrawQuad(const glm::vec3& position, const glm::vec2& size, const glm::vec4& color) {
    glm::mat4 transform =
        glm::translate(glm::mat4(1.0f), position) * glm::scale(glm::mat4(1.0f), { size.x, size.y, 1.0f });

    DrawQuad(transform, m_Data->whiteTexture, color);
}

void BatchRenderer2D::DrawQuad(
    const glm::vec2& position, const glm::vec2& size, uint32_t textureID, const glm::vec4& color
) {
    DrawQuad({ position.x, position.y, 0.0f }, size, textureID, color);
}

void BatchRenderer2D::DrawQuad(
    const glm::vec3& position, const glm::vec2& size, uint32_t textureID, const glm::vec4& color
) {
    glm::mat4 transform =
        glm::translate(glm::mat4(1.0f), position) * glm::scale(glm::mat4(1.0f), { size.x, size.y, 1.0f });

    DrawQuad(transform, textureID, color);
}

void BatchRenderer2D::DrawRotatedQuad(
    const glm::vec2& position, const glm::vec2& size, float rotation, const glm::vec4& color
) {
    DrawRotatedQuad({ position.x, position.y, 0.0f }, size, rotation, color);
}

void BatchRenderer2D::DrawRotatedQuad(
    const glm::vec3& position, const glm::vec2& size, float rotation, const glm::vec4& color
) {
    glm::mat4 transform = glm::translate(glm::mat4(1.0f), position)
                          * glm::rotate(glm::mat4(1.0f), rotation, { 0.0f, 0.0f, 1.0f })
                          * glm::scale(glm::mat4(1.0f), { size.x, size.y, 1.0f });

    DrawQuad(transform, m_Data->whiteTexture, color);
}

void BatchRenderer2D::DrawRotatedQuad(
    const glm::vec2& position, const glm::vec2& size, float rotation, uint32_t textureID, const glm::vec4& color
) {
    DrawRotatedQuad({ position.x, position.y, 0.0f }, size, rotation, textureID, color);
}

void BatchRenderer2D::DrawRotatedQuad(
    const glm::vec3& position, const glm::vec2& size, float rotation, uint32_t textureID, const glm::vec4& color
) {
    glm::mat4 transform = glm::translate(glm::mat4(1.0f), position)
                          * glm::rotate(glm::mat4(1.0f), rotation, { 0.0f, 0.0f, 1.0f })
                          * glm::scale(glm::mat4(1.0f), { size.x, size.y, 1.0f });

    DrawQuad(transform, textureID, color);
}

void BatchRenderer2D::DrawQuad(const glm::mat4& transform, const glm::vec4& color, int entityID) {
    DrawQuad(transform, m_Data->whiteTexture, color, entityID);
}

void BatchRenderer2D::DrawQuad(const glm::mat4& transform, uint32_t textureID, const glm::vec4& color, int entityID) {
    DrawQuad(transform, textureID, m_Data->quadTexCoords, color, entityID);
}

void BatchRenderer2D::DrawQuad(
    const glm::mat4& transform, uint32_t textureID, const glm::vec2* texCoords, const glm::vec4& color, int entityID
) {
    Reserve(4, 6);

    if (textureID == static_cast<uint32_t>(-1) || textureID == 0) textureID = m_Data->whiteTexture;

    float textureIndex = 0.0f;
    if (textureID != m_Data->whiteTexture) {
        for (uint32_t i = 1; i < m_Data->textureSlotIndex; i++) {
            if (m_Data->textureSlots[i] == textureID) {
                textureIndex = static_cast<float>(i);
                break;
            }
        }

        if (textureIndex == 0.0f) {
            if (m_Data->textureSlotIndex >= Renderer2DData::gmaxTextureSlots) Flush();

            textureIndex = static_cast<float>(m_Data->textureSlotIndex);
            m_Data->textureSlots[m_Data->textureSlotIndex] = textureID;
            m_Data->textureSlotIndex++;
        }
    }

    auto vertexOffset = static_cast<uint32_t>(m_Data->quadVertexBufferPtr - m_Data->quadVertexBufferBase.get());

    // Vertex population (existing code)
    for (size_t i = 0; i < 4; i++) {
        m_Data->quadVertexBufferPtr->position = transform * m_Data->quadVertexPositions[i];
        m_Data->quadVertexBufferPtr->color = color;
        m_Data->quadVertexBufferPtr->uv = texCoords[i];
        m_Data->quadVertexBufferPtr->texIndex = textureIndex;
        m_Data->quadVertexBufferPtr->entityID = static_cast<float>(entityID);
        m_Data->quadVertexBufferPtr++;
    }

    // Index population
    m_Data->quadIndexBufferPtr[0] = vertexOffset + 0;
    m_Data->quadIndexBufferPtr[1] = vertexOffset + 1;
    m_Data->quadIndexBufferPtr[2] = vertexOffset + 2;

    m_Data->quadIndexBufferPtr[3] = vertexOffset + 2;
    m_Data->quadIndexBufferPtr[4] = vertexOffset + 3;
    m_Data->quadIndexBufferPtr[5] = vertexOffset + 0;

    m_Data->quadIndexBufferPtr += 6;

    m_Data->quadIndexCount += 6;
    m_Data->stats.quadCount++;
}

// ===== Shape Drawing Implementation =====

void BatchRenderer2D::DrawLine(const glm::vec2& p0, const glm::vec2& p1, const glm::vec4& color, float thickness) {
    DrawLine(glm::vec3(p0, 0.0f), glm::vec3(p1, 0.0f), color, thickness);
}

void BatchRenderer2D::DrawLine(const glm::vec3& p0, const glm::vec3& p1, const glm::vec4& color, float thickness) {
    // Create a quad along the line with the specified thickness
    glm::vec3 direction = p1 - p0;
    float length = glm::length(glm::vec2(direction));
    if (length < 0.0001f) return;

    glm::vec3 normalized = direction / length;
    glm::vec3 perpendicular(-normalized.y, normalized.x, 0.0f);
    float halfThickness = thickness * 0.5f;

    // Four corners of the line quad
    glm::vec3 v0 = p0 - perpendicular * halfThickness;
    glm::vec3 v1 = p1 - perpendicular * halfThickness;
    glm::vec3 v2 = p1 + perpendicular * halfThickness;
    glm::vec3 v3 = p0 + perpendicular * halfThickness;

    Reserve(4, 6);

    glm::vec2 defaultUV(0.5f, 0.5f);// Center of white texture

    m_Data->quadVertexBufferPtr->position = v0;
    m_Data->quadVertexBufferPtr->color = color;
    m_Data->quadVertexBufferPtr->uv = defaultUV;
    m_Data->quadVertexBufferPtr->texIndex = 0.0f;
    m_Data->quadVertexBufferPtr->entityID = -1.0f;
    m_Data->quadVertexBufferPtr++;

    m_Data->quadVertexBufferPtr->position = v1;
    m_Data->quadVertexBufferPtr->color = color;
    m_Data->quadVertexBufferPtr->uv = defaultUV;
    m_Data->quadVertexBufferPtr->texIndex = 0.0f;
    m_Data->quadVertexBufferPtr->entityID = -1.0f;
    m_Data->quadVertexBufferPtr++;

    m_Data->quadVertexBufferPtr->position = v2;
    m_Data->quadVertexBufferPtr->color = color;
    m_Data->quadVertexBufferPtr->uv = defaultUV;
    m_Data->quadVertexBufferPtr->texIndex = 0.0f;
    m_Data->quadVertexBufferPtr->entityID = -1.0f;
    m_Data->quadVertexBufferPtr++;

    m_Data->quadVertexBufferPtr->position = v3;
    m_Data->quadVertexBufferPtr->color = color;
    m_Data->quadVertexBufferPtr->uv = defaultUV;
    m_Data->quadVertexBufferPtr->texIndex = 0.0f;
    m_Data->quadVertexBufferPtr->entityID = -1.0f;
    m_Data->quadVertexBufferPtr++;

    // Index population
    uint32_t vertexOffset = static_cast<uint32_t>(m_Data->quadVertexBufferPtr - m_Data->quadVertexBufferBase.get()) - 4;
    m_Data->quadIndexBufferPtr[0] = vertexOffset + 0;
    m_Data->quadIndexBufferPtr[1] = vertexOffset + 1;
    m_Data->quadIndexBufferPtr[2] = vertexOffset + 2;

    m_Data->quadIndexBufferPtr[3] = vertexOffset + 2;
    m_Data->quadIndexBufferPtr[4] = vertexOffset + 3;
    m_Data->quadIndexBufferPtr[5] = vertexOffset + 0;

    m_Data->quadIndexBufferPtr += 6;

    m_Data->quadIndexCount += 6;
    m_Data->stats.lineCount++;
}

void BatchRenderer2D::DrawCircle(const glm::vec2& center, float radius, const glm::vec4& color, int segments) {
    DrawCircle(glm::vec3(center, 0.0f), radius, color, segments);
}

void BatchRenderer2D::DrawCircle(const glm::vec3& center, float radius, const glm::vec4& color, int segments) {
    float angleStep = 2.0f * glm::pi<float>() / static_cast<float>(segments);
    for (int i = 0; i < segments; ++i) {
        float angle0 = angleStep * i;
        float angle1 = angleStep * (i + 1);

        glm::vec3 p0 = center + glm::vec3(std::cos(angle0) * radius, std::sin(angle0) * radius, 0.0f);
        glm::vec3 p1 = center + glm::vec3(std::cos(angle1) * radius, std::sin(angle1) * radius, 0.0f);

        DrawLine(p0, p1, color, 1.0f);
    }
    m_Data->stats.circleCount++;
}

void BatchRenderer2D::DrawCircleFilled(const glm::vec2& center, float radius, const glm::vec4& color, int segments) {
    DrawCircleFilled(glm::vec3(center, 0.0f), radius, color, segments);
}

void BatchRenderer2D::DrawCircleFilled(const glm::vec3& center, float radius, const glm::vec4& color, int segments) {
    // Draw as triangle fan using multiple triangles
    float angleStep = 2.0f * glm::pi<float>() / static_cast<float>(segments);

    for (int i = 0; i < segments; ++i) {
        float angle0 = angleStep * i;
        float angle1 = angleStep * (i + 1);

        glm::vec3 p0 = center;
        glm::vec3 p1 = center + glm::vec3(std::cos(angle0) * radius, std::sin(angle0) * radius, 0.0f);
        glm::vec3 p2 = center + glm::vec3(std::cos(angle1) * radius, std::sin(angle1) * radius, 0.0f);

        DrawTriangleFilled(p0, p1, p2, color);
    }
    m_Data->stats.circleCount++;
}

void BatchRenderer2D::DrawTriangle(
    const glm::vec2& p0, const glm::vec2& p1, const glm::vec2& p2, const glm::vec4& color
) {
    DrawTriangle(glm::vec3(p0, 0.0f), glm::vec3(p1, 0.0f), glm::vec3(p2, 0.0f), color);
}

void BatchRenderer2D::DrawTriangle(
    const glm::vec3& p0, const glm::vec3& p1, const glm::vec3& p2, const glm::vec4& color
) {
    DrawLine(p0, p1, color, 1.0f);
    DrawLine(p1, p2, color, 1.0f);
    DrawLine(p2, p0, color, 1.0f);
}

void BatchRenderer2D::DrawTriangleFilled(
    const glm::vec2& p0, const glm::vec2& p1, const glm::vec2& p2, const glm::vec4& color
) {
    DrawTriangleFilled(glm::vec3(p0, 0.0f), glm::vec3(p1, 0.0f), glm::vec3(p2, 0.0f), color);
}

void BatchRenderer2D::DrawTriangleFilled(
    const glm::vec3& p0, const glm::vec3& p1, const glm::vec3& p2, const glm::vec4& color
) {
    // For triangles, we need to use 2 triangles forming a degenerate quad
    // We'll use the same vertex layout but with careful positioning
    Reserve(4, 6);

    glm::vec2 defaultUV(0.5f, 0.5f);

    // Vertex 0
    m_Data->quadVertexBufferPtr->position = p0;
    m_Data->quadVertexBufferPtr->color = color;
    m_Data->quadVertexBufferPtr->uv = defaultUV;
    m_Data->quadVertexBufferPtr->texIndex = 0.0f;
    m_Data->quadVertexBufferPtr->entityID = -1.0f;
    m_Data->quadVertexBufferPtr++;

    // Vertex 1
    m_Data->quadVertexBufferPtr->position = p1;
    m_Data->quadVertexBufferPtr->color = color;
    m_Data->quadVertexBufferPtr->uv = defaultUV;
    m_Data->quadVertexBufferPtr->texIndex = 0.0f;
    m_Data->quadVertexBufferPtr->entityID = -1.0f;
    m_Data->quadVertexBufferPtr++;

    // Vertex 2
    m_Data->quadVertexBufferPtr->position = p2;
    m_Data->quadVertexBufferPtr->color = color;
    m_Data->quadVertexBufferPtr->uv = defaultUV;
    m_Data->quadVertexBufferPtr->texIndex = 0.0f;
    m_Data->quadVertexBufferPtr->entityID = -1.0f;
    m_Data->quadVertexBufferPtr++;

    // Vertex 3 (duplicate of vertex 2 to complete the quad - degenerate triangle)
    m_Data->quadVertexBufferPtr->position = p2;
    m_Data->quadVertexBufferPtr->color = color;
    m_Data->quadVertexBufferPtr->uv = defaultUV;
    m_Data->quadVertexBufferPtr->texIndex = 0.0f;
    m_Data->quadVertexBufferPtr->entityID = -1.0f;
    m_Data->quadVertexBufferPtr++;

    // Index population
    uint32_t vertexOffset = static_cast<uint32_t>(m_Data->quadVertexBufferPtr - m_Data->quadVertexBufferBase.get()) - 4;
    m_Data->quadIndexBufferPtr[0] = vertexOffset + 0;
    m_Data->quadIndexBufferPtr[1] = vertexOffset + 1;
    m_Data->quadIndexBufferPtr[2] = vertexOffset + 2;

    m_Data->quadIndexBufferPtr[3] = vertexOffset + 2;
    m_Data->quadIndexBufferPtr[4] = vertexOffset + 3;
    m_Data->quadIndexBufferPtr[5] = vertexOffset + 0;

    m_Data->quadIndexBufferPtr += 6;

    m_Data->quadIndexCount += 6;
    m_Data->stats.triangleCount++;
}

void BatchRenderer2D::DrawPolygon(const std::vector<glm::vec2>& vertices, const glm::vec4& color, float thickness) {
    std::vector<glm::vec3> vertices3D;
    vertices3D.reserve(vertices.size());
    for (const auto& v : vertices) {
        vertices3D.push_back(glm::vec3(v, 0.0f));
    }
    DrawPolygon(vertices3D, color, thickness);
}

void BatchRenderer2D::DrawPolygon(const std::vector<glm::vec3>& vertices, const glm::vec4& color, float thickness) {
    if (vertices.size() < 3) return;

    for (size_t i = 0; i < vertices.size(); ++i) {
        size_t next = (i + 1) % vertices.size();
        DrawLine(vertices[i], vertices[next], color, thickness);
    }
}

void BatchRenderer2D::DrawPolygonFilled(const std::vector<glm::vec2>& vertices, const glm::vec4& color) {
    std::vector<glm::vec3> vertices3D;
    vertices3D.reserve(vertices.size());
    for (const auto& v : vertices) {
        vertices3D.push_back(glm::vec3(v, 0.0f));
    }
    DrawPolygonFilled(vertices3D, color);
}

void BatchRenderer2D::DrawPolygonFilled(const std::vector<glm::vec3>& vertices, const glm::vec4& color) {
    if (vertices.size() < 3) return;

    // Simple triangle fan for convex polygons
    for (size_t i = 1; i < vertices.size() - 1; ++i) {
        DrawTriangleFilled(vertices[0], vertices[i], vertices[i + 1], color);
    }
}

void BatchRenderer2D::DrawRect(
    const glm::vec2& position, const glm::vec2& size, const glm::vec4& color, float thickness
) {
    DrawRect(glm::vec3(position, 0.0f), size, color, thickness);
}

void BatchRenderer2D::DrawRect(
    const glm::vec3& position, const glm::vec2& size, const glm::vec4& color, float thickness
) {
    glm::vec3 topLeft = position;
    glm::vec3 topRight = position + glm::vec3(size.x, 0.0f, 0.0f);
    glm::vec3 bottomRight = position + glm::vec3(size.x, size.y, 0.0f);
    glm::vec3 bottomLeft = position + glm::vec3(0.0f, size.y, 0.0f);

    DrawLine(topLeft, topRight, color, thickness);
    DrawLine(topRight, bottomRight, color, thickness);
    DrawLine(bottomRight, bottomLeft, color, thickness);
    DrawLine(bottomLeft, topLeft, color, thickness);
}

void BatchRenderer2D::DrawGeometry(
    const std::vector<BatchVertex>& vertices,
    const std::vector<uint32_t>& indices,
    uint32_t textureID,
    const glm::mat4& transform
) {
    if (vertices.empty() || indices.empty()) return;

    // More than one batch can hold: draw it in pieces.
    if (vertices.size() > Renderer2DData::gmaxVertices || indices.size() > Renderer2DData::gmaxIndices) {
        SplitGeometry(
            vertices,
            indices,
            Renderer2DData::gmaxVertices,
            Renderer2DData::gmaxIndices,
            [&](const std::vector<BatchVertex>& pieceVertices, const std::vector<uint32_t>& pieceIndices) {
                DrawGeometry(pieceVertices, pieceIndices, textureID, transform);
            }
        );
        return;
    }

    Reserve(vertices.size(), indices.size());

    // Handle texture
    if (textureID == static_cast<uint32_t>(-1) || textureID == 0) textureID = m_Data->whiteTexture;

    float textureIndex = 0.0f;
    if (textureID != m_Data->whiteTexture) {
        for (uint32_t i = 1; i < m_Data->textureSlotIndex; i++) {
            if (m_Data->textureSlots[i] == textureID) {
                textureIndex = static_cast<float>(i);
                break;
            }
        }

        if (textureIndex == 0.0f) {
            if (m_Data->textureSlotIndex >= Renderer2DData::gmaxTextureSlots) Flush();

            textureIndex = static_cast<float>(m_Data->textureSlotIndex);
            m_Data->textureSlots[m_Data->textureSlotIndex] = textureID;
            m_Data->textureSlotIndex++;
        }
    }

    // Current vertex count (offset for indices)
    auto vertexOffset = static_cast<uint32_t>(m_Data->quadVertexBufferPtr - m_Data->quadVertexBufferBase.get());

    // Copy vertices
    for (const auto& vertex : vertices) {
        m_Data->quadVertexBufferPtr->position = transform * glm::vec4(vertex.position, 1.0f);
        m_Data->quadVertexBufferPtr->color = vertex.color;
        m_Data->quadVertexBufferPtr->uv = vertex.uv;
        m_Data->quadVertexBufferPtr->texIndex = textureIndex;
        m_Data->quadVertexBufferPtr->entityID = vertex.entityID;
        m_Data->quadVertexBufferPtr++;
    }

    // Copy indices (with offset)
    for (uint32_t index : indices) {
        *m_Data->quadIndexBufferPtr = vertexOffset + index;
        m_Data->quadIndexBufferPtr++;
    }

    m_Data->quadIndexCount += static_cast<uint32_t>(indices.size());
    m_Data->stats.quadCount += static_cast<uint32_t>(indices.size()) / 6;// Approx
}

void BatchRenderer2D::SetTarget(const CanvasTarget& target) {
    LeaveTarget();
    UseMask({});
    m_Data->isInTexture = true;
    m_Data->target = target;
    uint32_t& masks = m_Data->maskCounts[target.textureID];
    if (target.clear) masks = 0;
    if (GfxFactory::GetBackend() == GfxBackend::WebGPU) {
        m_Data->closedCommands.emplace_back().target = std::make_shared<CanvasTarget>(target);
        UseMask({ .reference = masks });
        return;
    }

    // A texture cannot be drawn on while a shader might read it, even if it does not.
    for (uint32_t i = 0; i < m_Data->textureSlots.size(); ++i) {
        glActiveTexture(GL_TEXTURE0 + i);
        glBindTexture(GL_TEXTURE_2D, m_Data->whiteTexture);
    }
    glBindFramebuffer(GL_FRAMEBUFFER, GfxFactory::GetDrawFramebuffer(target.textureID));
    glViewport(0, 0, target.size.x, target.size.y);
    if (m_Data->passOutput.testsDepth) glDisable(GL_DEPTH_TEST);
    if (target.clear) {
        const glm::vec4& c = target.clearColor;
        glClearColor(c.r, c.g, c.b, c.a);
        glClear(GL_COLOR_BUFFER_BIT);
        GfxFactory::ForgetCanvasDepth(target.textureID);
    }
    // The first row of a texture is the bottom of a framebuffer: turned over, so
    // that a texture drawn into reads the same way as one uploaded.
    const glm::vec2 end = target.origin + target.extent;
    m_Data->textureShader->SetUniform(
        "Projection", glm::ortho(target.origin.x, end.x, target.origin.y, end.y, -1.0f, 1.0f)
    );
    UseMask({ .reference = masks });
}

void BatchRenderer2D::ResetTarget() {
    if (!m_Data->isInTexture) return;
    LeaveTarget();
    UseMask({});
    m_Data->isInTexture = false;
    const uint32_t masks = m_Data->maskCounts[0];
    if (GfxFactory::GetBackend() == GfxBackend::WebGPU) {
        m_Data->closedCommands.emplace_back().target = std::make_shared<CanvasTarget>();
        UseMask({ .reference = masks });
        return;
    }
    glBindFramebuffer(GL_FRAMEBUFFER, m_Data->passOutput.framebuffer);
    glViewport(0, 0, m_Data->passOutput.size.x, m_Data->passOutput.size.y);
    if (m_Data->passOutput.testsDepth) glEnable(GL_DEPTH_TEST);
    m_Data->textureShader->SetUniform("Projection", m_Data->passProjection);
    UseMask({ .reference = masks });
}

void BatchRenderer2D::LeaveTarget() {
    Flush();
    LeaveShaders();
    if (m_Data->isInTexture && GfxFactory::GetBackend() == GfxBackend::OpenGL)
        GfxFactory::ResolveCanvasTexture(m_Data->target.textureID);
}

void BatchRenderer2D::CopyTarget(const CanvasCopy& copy) {
    Flush();
    LeaveShaders();
    if (GfxFactory::GetBackend() == GfxBackend::WebGPU) {
        m_Data->closedCommands.emplace_back().copy = std::make_shared<CanvasCopy>(copy);
        return;
    }

    const Output& output = m_Data->passOutput;
    const bool isInTexture = m_Data->isInTexture;
    const glm::ivec2 whole = isInTexture ? m_Data->target.size : output.size;
    const glm::ivec2 from = glm::max(copy.origin, glm::ivec2(0));
    const glm::ivec2 size = glm::min(copy.origin + copy.size, whole) - from;
    const glm::ivec2 to = from - copy.origin;
    const bool isEmpty = size.x <= 0 || size.y <= 0 || (!isInTexture && !output.isScreen);

    const GLuint framebuffer = GfxFactory::GetFramebuffer(copy.textureID);
    if (isEmpty || size != copy.size) {
        glBindFramebuffer(GL_FRAMEBUFFER, framebuffer);
        glClearColor(0.0f, 0.0f, 0.0f, 0.0f);
        glClear(GL_COLOR_BUFFER_BIT);
    }
    glActiveTexture(GL_TEXTURE0);
    if (!isEmpty && isInTexture) {
        GfxFactory::ResolveCanvasTexture(m_Data->target.textureID);
        glBindFramebuffer(GL_FRAMEBUFFER, GfxFactory::GetFramebuffer(m_Data->target.textureID));
        glBindTexture(GL_TEXTURE_2D, copy.textureID);
        glCopyTexSubImage2D(GL_TEXTURE_2D, 0, to.x, to.y, from.x, from.y, size.x, size.y);
    } else if (!isEmpty) {
        // The screen has its first row at the top and a texture at the bottom, and a
        // screen with more than one sample cannot be turned over while it is copied.
        glm::ivec2& room = m_Data->copySize;
        if (room.x < size.x || room.y < size.y) {
            if (room.x) GfxFactory::ReleaseTexture(m_Data->copyTexture);
            room = glm::max(room, size);
            m_Data->copyTexture = GfxFactory::CreateCanvasTexture(room.x, room.y);
        }
        const GLuint upright = GfxFactory::GetFramebuffer(m_Data->copyTexture);
        const int bottom = whole.y - from.y - size.y;
        glBindFramebuffer(GL_FRAMEBUFFER, output.framebuffer);
        if (output.framebuffer == 0) {
            glBindTexture(GL_TEXTURE_2D, m_Data->copyTexture.id);
            glCopyTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, from.x, bottom, size.x, size.y);
        } else {
            glBindFramebuffer(GL_DRAW_FRAMEBUFFER, upright);
            const int right = from.x + size.x;
            const int top = bottom + size.y;
            glBlitFramebuffer(from.x, bottom, right, top, 0, 0, size.x, size.y, GL_COLOR_BUFFER_BIT, GL_NEAREST);
        }
        glBindFramebuffer(GL_READ_FRAMEBUFFER, upright);
        glBindFramebuffer(GL_DRAW_FRAMEBUFFER, framebuffer);
        const glm::ivec2 end = to + size;
        glBlitFramebuffer(0, 0, size.x, size.y, to.x, end.y, end.x, to.y, GL_COLOR_BUFFER_BIT, GL_NEAREST);
    }
    glBindFramebuffer(
        GL_FRAMEBUFFER, isInTexture ? GfxFactory::GetDrawFramebuffer(m_Data->target.textureID) : output.framebuffer
    );
    CheckBatchErrors("CopyTarget");
}

void BatchRenderer2D::UseMask(CanvasMaskState state) {
    if (state == m_Data->mask) return;
    Flush();
    m_Data->mask = state;
    if (GfxFactory::GetBackend() == GfxBackend::WebGPU) return;

    const auto reference = static_cast<GLint>(state.reference);
    const bool isDrawing = state.step == CanvasMaskStep::Draw;
    const GLboolean writesColor = isDrawing ? GL_TRUE : GL_FALSE;
    glColorMask(writesColor, writesColor, writesColor, writesColor);
    if (isDrawing && reference == 0) {
        glDisable(GL_STENCIL_TEST);
        return;
    }
    glEnable(GL_STENCIL_TEST);
    glStencilFunc(state.step == CanvasMaskStep::Restore ? GL_LESS : GL_EQUAL, reference, 0xff);
    glStencilOp(
        GL_KEEP,
        GL_KEEP,
        isDrawing                              ? GL_KEEP
        : state.step == CanvasMaskStep::Add    ? GL_INCR
        : state.step == CanvasMaskStep::Remove ? GL_DECR
                                               : GL_REPLACE
    );
}

void BatchRenderer2D::DrawCover() {
    std::array<glm::vec2, 4> corners;
    const CanvasTarget& target = m_Data->target;
    const glm::mat4 toWorld = glm::inverse(m_Data->passProjection);
    for (int i = 0; i < 4; ++i) {
        const glm::vec2 side(i == 1 || i == 2, i >= 2);
        if (m_Data->isInTexture) {
            corners[i] = target.origin + target.extent * side;
        } else {
            const glm::vec4 p = toWorld * glm::vec4(side * 2.0f - 1.0f, 0.0f, 1.0f);
            corners[i] = glm::vec2(p) / p.w;
        }
    }
    std::vector<BatchVertex> vertices;
    for (const glm::vec2& corner : corners)
        vertices.push_back({ .position = glm::vec3(corner, 0.0f), .color = glm::vec4(1.0f), .uv = glm::vec2(0.5f) });
    DrawGeometry(vertices, { 0, 1, 2, 0, 2, 3 }, 0, glm::mat4(1.0f));
}

void BatchRenderer2D::PushMask(
    const std::vector<BatchVertex>& vertices, const std::vector<uint32_t>& indices, bool isInverse
) {
    Flush();
    if (GfxFactory::GetBackend() == GfxBackend::OpenGL) PrepareDepth();
    uint32_t& count = m_Data->maskCounts[m_Data->isInTexture ? m_Data->target.textureID : 0];
    UseMask({ CanvasMaskStep::Add, count });
    count++;
    if (isInverse) {
        DrawCover();
        UseMask({ CanvasMaskStep::Remove, count });
    }
    DrawGeometry(vertices, indices, 0, glm::mat4(1.0f));
    UseMask({ .reference = count });
}

void BatchRenderer2D::PopMask() {
    uint32_t& count = m_Data->maskCounts[m_Data->isInTexture ? m_Data->target.textureID : 0];
    if (count == 0) return;
    count--;
    UseMask({ CanvasMaskStep::Restore, count });
    DrawCover();
    UseMask({ .reference = count });
}

void BatchRenderer2D::PrepareDepth() {
    const Output& output = m_Data->passOutput;
    if (m_Data->isInTexture) {
        GfxFactory::UseCanvasDepth(m_Data->target.textureID);
    } else if (!m_Data->isScreenDepthReady) {
        glDepthMask(GL_TRUE);
        glClear(GL_STENCIL_BUFFER_BIT | (output.isScreen ? GL_DEPTH_BUFFER_BIT : 0));
        m_Data->isScreenDepthReady = true;
    }
    glDepthMask(output.testsDepth ? GL_FALSE : GL_TRUE);
}

void BatchRenderer2D::UseDrawState(const CanvasShaderDraw& draw, bool isOn) {
    const Output& output = m_Data->passOutput;
    const bool isInTexture = m_Data->isInTexture;
    if (draw.flags & DRAW_TEST_DEPTH) {
        const bool testsAnyway = output.testsDepth && !isInTexture;
        if (isOn) {
            PrepareDepth();
            glEnable(GL_DEPTH_TEST);
            glDepthMask(draw.flags & DRAW_WRITE_DEPTH ? GL_TRUE : GL_FALSE);
        } else {
            if (!testsAnyway) glDisable(GL_DEPTH_TEST);
            glDepthMask(output.testsDepth ? GL_FALSE : GL_TRUE);
        }
    }
    if (draw.flags & DRAW_CULL_BACK) {
        // Textures are drawn upside down, which turns triangles round.
        const bool isClockwise = ((draw.flags & DRAW_CLOCKWISE_FRONT) != 0) != isInTexture;
        if (isOn)
            glEnable(GL_CULL_FACE);
        else
            glDisable(GL_CULL_FACE);
        glCullFace(GL_BACK);
        glFrontFace(isOn && isClockwise ? GL_CW : GL_CCW);
    }
    if (draw.depthBias) {
        if (isOn)
            glEnable(GL_POLYGON_OFFSET_FILL);
        else
            glDisable(GL_POLYGON_OFFSET_FILL);
        glPolygonOffset(1.0f, static_cast<float>(draw.depthBias));
    }
}

CanvasShaders& BatchRenderer2D::GetShaders() {
    return m_Data->shaders;
}

void BatchRenderer2D::DrawShader(const CanvasShaderDraw& draw) {
    Flush();
    m_Data->stats.drawCalls++;
    if (GfxFactory::GetBackend() == GfxBackend::WebGPU) {
        BatchDrawCommand& command = m_Data->closedCommands.emplace_back();
        command.shader = std::make_shared<CanvasShaderDraw>(draw);
        command.blendMode = m_Data->currentBlendMode;
        command.mask = m_Data->mask;
        return;
    }
    UseBlendMode();
    UseDrawState(draw, true);
    m_Data->shaders.Draw(draw);
    UseDrawState(draw, false);
}

void BatchRenderer2D::LeaveShaders() {
    if (m_Data->shaders.Leave()) m_Data->textureShader->Activate();
}

void BatchRenderer2D::UseBlendMode() {
    if (m_Data->appliedBlendMode == m_Data->currentBlendMode) return;
    ApplyBlendMode(m_Data->currentBlendMode);
    m_Data->appliedBlendMode = m_Data->currentBlendMode;
}

std::vector<BatchDrawCommand> BatchRenderer2D::DrainToCommands() {
    ResetTarget();
    UseMask({});
    CloseBatch();
    return std::exchange(m_Data->closedCommands, {});
}

BatchStats BatchRenderer2D::GetStats() {
    return m_Data->stats;
}

void BatchRenderer2D::ResetStats() {
    memset(&m_Data->stats, 0, sizeof(BatchStats));
}

void BatchRenderer2D::SetBlendMode(BlendMode mode) {
    if (m_Data->currentBlendMode != mode) {
        // Flush current batch before changing blend mode
        Flush();
        m_Data->currentBlendMode = mode;
    }
}

BlendMode BatchRenderer2D::GetBlendMode() const {
    return m_Data->currentBlendMode;
}
