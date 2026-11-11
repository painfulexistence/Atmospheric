#pragma once
// ─────────────────────────────────────────────────────────────────────────────
// TilemapComponent — draws the visible tiles of a Tilemap2D as batched textured
// quads on the 2D canvas (a CanvasDrawable), instead of the immediate-mode
// Tilemap2D::Draw. Mirrors that method's viewport culling and tileset UV math.
//
// The example 2D path is screen-space (top-left origin, +Y down) with a
// hand-rolled scrolling camera, so the component takes a camera-offset getter
// (e.g. Camera2DComponent::OffsetGetter()) and draws at world-minus-offset. Pass
// a getter that always returns {0,0} for a static, non-scrolling map.
// ─────────────────────────────────────────────────────────────────────────────
#include "batch_renderer_2d.hpp"
#include "canvas_drawable.hpp"
#include "game_object.hpp"
#include "globals.hpp"
#include "graphics_subsystem.hpp"
#include "tilemap_2d.hpp"
#include <algorithm>
#include <functional>
#include <glm/glm.hpp>
#include <glm/gtc/matrix_transform.hpp>

class TilemapComponent : public CanvasDrawable {
public:
    TilemapComponent(
        GameObject* go,
        Tilemap2D* map,
        uint32_t tilesetTex,
        std::function<glm::vec2()> getCameraOffset,
        int screenW,
        int screenH,
        CanvasLayer layer = CanvasLayer::LAYER_WORLD_BACK
    )
      : CanvasDrawable(go), _map(map), _tex(tilesetTex), _getCam(std::move(getCameraOffset)), _screenW(screenW),
        _screenH(screenH), _layer(layer) {
    }

    std::string GetName() const override {
        return "TilemapComponent";
    }
    void OnAttach() override {
        GraphicsSubsystem::Get()->RegisterCanvasDrawable(this);
    }
    void OnDetach() override {
        if (gameObject && gameObject->GetApp() && GraphicsSubsystem::Get())
            GraphicsSubsystem::Get()->UnregisterCanvasDrawable(this);
    }
    CanvasLayer GetLayer() const override {
        return _layer;
    }
    bool CanTick() const override {
        return false;
    }

    void Draw(BatchRenderer2D* renderer) override {
        if (!gameObject->isActive || !_map) return;
        const Tilemap2DData& d = _map->GetData();
        const glm::vec2 cam = _getCam ? _getCam() : glm::vec2(0.0f);
        const int ts = d.tileSize, cols = d.tilesetCols, rows = d.tilesetRows;
        if (ts <= 0 || cols <= 0 || rows <= 0) return;

        const int startCol = std::max(0, static_cast<int>(cam.x / ts));
        const int startRow = std::max(0, static_cast<int>(cam.y / ts));
        const int endCol = std::min(d.width, startCol + _screenW / ts + 2);
        const int endRow = std::min(d.height, startRow + _screenH / ts + 2);

        for (int row = startRow; row < endRow; row++) {
            for (int col = startCol; col < endCol; col++) {
                int idx = d.tiles[row * d.width + col];
                if (idx < 0) continue;
                float sx = static_cast<float>(col * ts) - cam.x;
                float sy = static_cast<float>(row * ts) - cam.y;
                int tc = idx % cols, tr = idx / cols;
                float uMin = static_cast<float>(tc) / cols, uMax = static_cast<float>(tc + 1) / cols;
                float vMin = static_cast<float>(tr) / rows, vMax = static_cast<float>(tr + 1) / rows;
                glm::vec2 uvs[4] = { { uMin, vMin }, { uMax, vMin }, { uMax, vMax }, { uMin, vMax } };
                glm::mat4 t = glm::translate(glm::mat4(1.0f), glm::vec3(sx + ts * 0.5f, sy + ts * 0.5f, 0.0f));
                t = glm::scale(t, glm::vec3(static_cast<float>(ts), static_cast<float>(ts), 1.0f));
                renderer->DrawQuad(t, _tex, uvs, glm::vec4(1.0f));
            }
        }
    }

private:
    Tilemap2D* _map;
    uint32_t _tex;
    std::function<glm::vec2()> _getCam;
    int _screenW, _screenH;
    CanvasLayer _layer;
};
