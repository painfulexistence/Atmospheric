#pragma once
// ─────────────────────────────────────────────────────────────────────────────
// Camera2DComponent — a lightweight screen-space 2D camera.
//
// Holds the top-left corner of the view in world pixels (the camX/camY that
// Tilemap2D::Draw and the screen-space CanvasPass already speak), and provides
// follow + map-clamp helpers. Drive it from gameplay each frame:
//
//     cam->Follow(player.center());
//     cam->ClampToMap(map.GetPixelWidth(), map.GetPixelHeight());
//     auto off = cam->GetOffset();            // subtract from world positions
//
// This matches the engine's 2D convention (top-left origin, +Y down) used by
// SpriteComponent/TilemapComponent on the screen-space canvas. It deliberately
// does NOT drive the perspective/ortho CameraComponent: that path centres the
// ortho box on the origin with +Y up (glm::ortho(-w/2, w/2, -h/2, h/2)), which
// is upside-down relative to 2D tile space — adopting it would need a Y-flip in
// the camera/CanvasPass. See docs for that larger follow-up.
// ─────────────────────────────────────────────────────────────────────────────
#include "component.hpp"
#include <algorithm>
#include <functional>
#include <glm/glm.hpp>

class Camera2DComponent : public Component {
public:
    Camera2DComponent(GameObject* owner, int viewportW, int viewportH) : _vpW(viewportW), _vpH(viewportH) {
        gameObject = owner;
    }

    std::string GetName() const override {
        return "Camera2D";
    }

    // Centre the view on a world-space point (e.g. the player's centre).
    void Follow(glm::vec2 targetCenter) {
        _pos = targetCenter - glm::vec2(_vpW * 0.5f, _vpH * 0.5f);
    }

    // Clamp the view so it never shows past the edges of a map of this pixel size.
    void ClampToMap(int mapPixelW, int mapPixelH) {
        _pos.x = std::clamp(_pos.x, 0.0f, static_cast<float>(std::max(0, mapPixelW - _vpW)));
        _pos.y = std::clamp(_pos.y, 0.0f, static_cast<float>(std::max(0, mapPixelH - _vpH)));
    }

    void SnapTo(glm::vec2 topLeft) {
        _pos = topLeft;
    }

    // Top-left of the view in world pixels. Subtract from a world position to get
    // its screen position.
    glm::vec2 GetOffset() const {
        return _pos;
    }

    void SetViewport(int w, int h) {
        _vpW = w;
        _vpH = h;
    }

    // Convenience getter to hand to TilemapComponent et al.
    std::function<glm::vec2()> OffsetGetter() {
        return [this]() { return _pos; };
    }

private:
    glm::vec2 _pos{ 0.0f, 0.0f };
    int _vpW, _vpH;
};
