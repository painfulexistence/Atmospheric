#pragma once
#include "buffer.hpp"
#include "camera_component.hpp"
#include "config.hpp"
#include "font_manager.hpp"
#include "light_component.hpp"
#include "mesh.hpp"
#include "mesh_renderer_component.hpp"
#include "render_target.hpp"
#include "shader.hpp"
#include "subsystem.hpp"
#include "sun_component.hpp"
#include "vertex.hpp"
#include <glm/mat4x4.hpp>
#include <glm/vec2.hpp>
#include <glm/vec3.hpp>
#include <glm/vec4.hpp>
#include <memory>
#include <stack>
#include <unordered_map>

class SpriteComponent;

enum class DrawMode { Static, Dynamic, Stream };

struct CanvasVertex {
    glm::vec2 position;
    glm::vec2 texCoord;
    glm::vec4 color;
    int texIndex = 0;
    CanvasLayer layer;
};

struct CameraData {
    glm::mat4 viewMatrix;
    glm::mat4 projectionMatrix;
};

// InstanceData moved to vertex.hpp (included above) so RenderCommand and
// MeshInstancerComponent can reference it without depending on this subsystem header.

class Renderer;

class MeshRendererComponent;
class MeshInstancerComponent;
class CanvasDrawable;
class SpriteComponent;
class CameraComponent;
class LightComponent;
class BatchRenderer2D;
struct BatchDrawCommand;

class GraphicsSubsystem : public Subsystem {
private:
    static GraphicsSubsystem* _instance;

public:
    static GraphicsSubsystem* Get() {
        return _instance;
    }
    std::vector<GLuint> canvasTextures;
    std::vector<MeshRendererComponent*> renderables;
    // Instanced clouds — each submits one span command covering all its
    // instances, instead of one command per instance like `renderables`.
    std::vector<MeshInstancerComponent*> instancers;
    std::vector<CanvasDrawable*> canvasDrawables;
    std::vector<LightComponent*> directionalLights;
    std::vector<LightComponent*> pointLights;
    std::vector<CameraComponent*> cameras;
    std::vector<SunComponent*> sunComponents;

    std::vector<DebugVertex> debugLines;
    std::vector<CanvasVertex> canvasDrawList;
    int _debugLineCount = 0;
    int _canvasQuadCount = 0;

    std::unique_ptr<Mesh> debugLineMesh;
    std::unique_ptr<Mesh> canvasMesh;

    GraphicsSubsystem();
    ~GraphicsSubsystem();

    void Init(Application* app) override;
    void Process(float dt) override;
    void DrawImGui(float dt) override;

    void Reset();
    // Takes what the next Render() needs from the game, which neither changes nor asks
    // the game for it while it draws.
    void Publish();
    void Render(float dt);

    void PushDebugLine(DebugVertex from, DebugVertex to) {
        debugLines.push_back(from);
        debugLines.push_back(to);
    }

    // The first camera the game added. The default one registers itself before
    // any other, and only stands in while there is none; the same goes for lights.
    CameraComponent* GetMainCamera() const {
        for (auto* camera : cameras)
            if (camera != defaultCamera) return camera;
        return defaultCamera;
    }

    // The same for the renderer: as they were at the last Publish().
    const CameraView* GetShownCamera() const {
        return &_shownCamera;
    }
    const LightView* GetShownLight() const {
        return &_shownLight;
    }
    const std::vector<LightView>& GetShownPointLights() const {
        return _shownPointLights;
    }

    // Eye position of the view currently being rendered: the mirrored camera
    // while PlanarReflectionPass drives a reflection, otherwise the main
    // camera. Billboards read this so they face the correct camera in the
    // reflection RT as well as the main view. (Defined in the .cpp since it
    // dereferences the Renderer's view override.)
    glm::vec3 GetActiveEyePosition() const;

    LightComponent* GetMainLight() const {
        for (auto* light : directionalLights)
            if (light != defaultLight) return light;
        return defaultLight;
    }

    SunComponent* GetMainSun() const {
        return sunComponents.empty() ? nullptr : sunComponents[0];
    }

    ShaderProgram* GetShader(const std::string& name) const;
    ShaderProgram* GetShaderByID(uint32_t id) const;
    MeshHandle GetMesh(const std::string& name) const;

    MeshRendererComponent* RegisterMesh(MeshRendererComponent* mesh);
    MeshInstancerComponent* RegisterInstancer(MeshInstancerComponent* instancer);
    CameraComponent* RegisterCamera(CameraComponent* camera);
    LightComponent* RegisterLight(LightComponent* light);
    SunComponent* RegisterSun(SunComponent* sun);
    CanvasDrawable* RegisterCanvasDrawable(CanvasDrawable* drawable);

    void UnregisterCamera(CameraComponent* camera);
    void UnregisterLight(LightComponent* light);
    void UnregisterMesh(MeshRendererComponent* mesh);
    void UnregisterInstancer(MeshInstancerComponent* instancer);
    void UnregisterCanvasDrawable(CanvasDrawable* drawable);

    // ===== Render Target Management =====

    std::shared_ptr<RenderTarget> CreateRenderTarget(int width, int height, bool withDepth = false);
    std::shared_ptr<RenderTarget> CreateRenderTarget(const RenderTarget::Props& props);

    void PushRenderTarget(RenderTarget* target);
    void PopRenderTarget();
    void SetRenderTarget(RenderTarget* target);
    RenderTarget* GetCurrentRenderTarget() const;

    size_t GetRenderTargetStackDepth() const {
        return _renderTargetStack.size();
    }

    // GLBuffer (vertex/index buffer) management
    RenderMeshHandle AllocateRenderMesh(VertexFormat format, BufferUsage usage = BufferUsage::Static);
    void FreeRenderMesh(RenderMeshHandle handle);
    Buffer* GetRenderMesh(RenderMeshHandle handle);

    // ===== 2D Rendering (Queued for UI) =====
    void DrawQuad(float x, float y, float w, float h, float rotation, const glm::vec4& color);
    void DrawTexturedQuad(
        float x, float y, float w, float h, float rotation, uint32_t textureID, const glm::vec4& color
    );
    void DrawRect(float x, float y, float w, float h, const glm::vec4& color);
    void DrawLine(float x1, float y1, float x2, float y2, const glm::vec4& color);
    void DrawCircle(float x, float y, float radius, const glm::vec4& color);

    /// Draw a single tile from a tileset spritesheet.
    /// @param x,y    Top-left world pixel position of the tile.
    /// @param w,h    Tile size in pixels (usually tileSize x tileSize).
    /// @param texID  OpenGL texture ID of the tileset image.
    /// @param tilesetDims  vec2(numCols, numRows) of the tileset grid.
    /// @param tileCol,tileRow  Zero-based column and row of the desired tile.
    void DrawTile(
        float x,
        float y,
        float w,
        float h,
        uint32_t texID,
        const glm::vec2& tilesetDims,
        int tileCol,
        int tileRow,
        const glm::vec4& color = glm::vec4(1.0f)
    );

    /// Draw a sprite from a spritesheet with explicit UV coordinates.
    /// @param x,y     Top-left screen pixel position.
    /// @param w,h     Display size in pixels.
    /// @param texID   OpenGL texture ID.
    /// @param uvMin   Bottom-left UV (0-1)
    /// @param uvMax   Top-right   UV (0-1)
    void DrawSprite2D(
        float x,
        float y,
        float w,
        float h,
        uint32_t texID,
        const glm::vec2& uvMin,
        const glm::vec2& uvMax,
        const glm::vec4& color = glm::vec4(1.0f)
    );

    // ===== Text Rendering =====
    FontHandle LoadFont(const std::string& path, float baseSize);
    void UnloadFont(FontHandle id);
    FontHandle GetOrCreateDefaultFont();
    /// Returns the base size (in pixels) that the font was baked at, or 48.0f as fallback.
    float GetFontBaseSize(FontHandle fontID);
    void DrawText(FontHandle fontID, const std::string& text, float x, float y, float scale, const glm::vec4& color);
    void
        DrawText3D(FontHandle fontID, const std::string& text, glm::vec3 position, float scale, const glm::vec4& color);
    glm::vec2 MeasureText(FontHandle fontID, const std::string& text, float scale = 1.0f);
    float GetFontLineHeight(FontHandle fontID, float scale = 1.0f);

    std::unique_ptr<Renderer> renderer;

private:
    std::stack<RenderTarget*> _renderTargetStack;
    RenderTarget* _currentRenderTarget = nullptr;

    std::vector<std::shared_ptr<RenderTarget>> _renderTargets;
    CameraComponent* defaultCamera = nullptr;
    LightComponent* defaultLight = nullptr;

    CameraView _shownCamera;
    LightView _shownLight{};
    std::vector<LightView> _shownPointLights;

    std::unordered_map<uint32_t, std::unique_ptr<Buffer>> _renderMeshes;
    uint32_t _nextRenderMeshId = 0;

    FontManager _fontManager;

    static constexpr int MAX_CANVAS_TEXTURES = 32;

    void PushCanvasQuad(
        float x,
        float y,
        float w,
        float h,
        float angle,
        float pivotX,
        float pivotY,
        const glm::vec4& color,
        int texIndex,
        CanvasLayer layer = CanvasLayer::LAYER_WORLD_2D,
        const glm::vec2& uvMin = glm::vec2(0.0f),
        const glm::vec2& uvMax = glm::vec2(1.0f)
    );
    void PushCanvasQuadTiled(
        float x,
        float y,
        float w,
        float h,
        float angle,
        float pivotX,
        float pivotY,
        const glm::vec4& color,
        int texIndex,
        CanvasLayer layer = CanvasLayer::LAYER_WORLD_2D,
        const glm::vec2& tilesetSize = glm::vec2(1.0f),
        const glm::vec2& tileIndex = glm::vec2(0.0f)
    );

    // Helper: build UV-mapped BatchDrawCommand and submit to canvas queue.
    void SubmitUVQuad(
        float cx,
        float cy,
        float w,
        float h,
        uint32_t texID,
        const glm::vec2& uvMin,
        const glm::vec2& uvMax,
        const glm::vec4& color
    );

    struct TextCommand {
        FontHandle fontID;
        std::string text;
        float x, y, scale;
        glm::vec4 color;
    };
    std::vector<TextCommand> _textCommands;
    FontHandle _defaultFont = 0;

public:
    void RenderBufferedText(BatchRenderer2D* batch);
    // WebGPU path: converts buffered text commands into BatchDrawCommands,
    // appended to `out`. Consumed by UIPass (post-tonemap, straight to the
    // swapchain) to match the GL path, where RenderBufferedText also runs in
    // UIPass — routing text through CanvasPass/sceneRT would tonemap it
    // (white → grey).
    void FlushTextToCommands(std::vector<BatchDrawCommand>& out);
};
