#pragma once
#include "Atmospheric.hpp"
#include "stage_drawable.hpp"

// The Application behind the JavaScript frontend. Unlike the other frontends it
// does not run the loop: JavaScript creates it, then calls Step() once per
// animation frame, after its own update callbacks (see bindings/bind_core.cpp).
class JsApplication final : public Application {
public:
    using Application::Application;

    static JsApplication* Get() {
        return static_cast<JsApplication*>(Application::Get());
    }

    StageDrawable* GetStage() const {
        return _stage;
    }

    void Resize(int width, int height);

    void OnInit() override;
    void OnLoad() override {
    }
    void OnUpdate(float, float) override {
    }

private:
    StageDrawable* _stage = nullptr;
};
