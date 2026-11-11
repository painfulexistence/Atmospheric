#pragma once
// ─────────────────────────────────────────────────────────────────────────────
// Lighting2DComponent — draws a LightingSystem2D overlay (ambient darkness +
// soft light rings) as batched quads on the 2D canvas (a CanvasDrawable),
// instead of the immediate-mode LightingSystem2D::Apply. Default layer
// LAYER_EFFECTS sits above world sprites but below the RmlUi HUD, matching the
// "call after the scene" note on Apply().
//
// Lights are expected in screen space (as the owner fills them each frame), so
// this needs no camera. Mirrors Apply()'s math exactly.
// ─────────────────────────────────────────────────────────────────────────────
#include "batch_renderer_2d.hpp"
#include "canvas_drawable.hpp"
#include "game_object.hpp"
#include "globals.hpp"
#include "graphics_subsystem.hpp"
#include "lighting_2d.hpp"
#include <algorithm>
#include <glm/glm.hpp>

class Lighting2DComponent : public CanvasDrawable {
public:
    Lighting2DComponent(
        GameObject* go,
        LightingSystem2D* lighting,
        int screenW,
        int screenH,
        CanvasLayer layer = CanvasLayer::LAYER_EFFECTS
    )
      : CanvasDrawable(go), _lighting(lighting), _screenW(screenW), _screenH(screenH), _layer(layer) {
    }

    std::string GetName() const override {
        return "Lighting2DComponent";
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
        if (!gameObject->isActive || !_lighting) return;
        const LightingSystem2D& L = *_lighting;

        float ambientBrightness =
            std::max({ L.ambientR * L.ambientA, L.ambientG * L.ambientA, L.ambientB * L.ambientA });
        float darkness = std::max(0.0f, 1.0f - ambientBrightness * 1.5f);
        if (darkness > 0.01f)
            renderer->DrawQuad(
                glm::vec2(_screenW * 0.5f, _screenH * 0.5f),
                glm::vec2(static_cast<float>(_screenW), static_cast<float>(_screenH)),
                glm::vec4(L.ambientR * 0.05f, L.ambientG * 0.05f, L.ambientB * 0.05f, darkness)
            );

        constexpr int rings = 16;
        for (const auto& light : L.lights) {
            float clampedIntensity = std::min(light.intensity, 2.0f);
            for (int k = 0; k < rings; k++) {
                float t = static_cast<float>(k + 1) / rings;
                float rad = light.radius * t;
                float alpha = clampedIntensity * (1.0f - t) * (1.0f - t) * 0.30f;
                if (alpha < 0.003f) continue;
                renderer->DrawQuad(
                    glm::vec2(light.x, light.y),
                    glm::vec2(rad * 2.0f, rad * 2.0f),
                    glm::vec4(light.r, light.g, light.b, alpha)
                );
            }
        }
    }

private:
    LightingSystem2D* _lighting;
    int _screenW, _screenH;
    CanvasLayer _layer;
};
