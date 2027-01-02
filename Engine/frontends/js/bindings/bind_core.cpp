#include "../js_application.hpp"
#include "Atmospheric/gfx_factory.hpp"
#include "bindings.hpp"
#include <emscripten/em_js.h>
#include <emscripten/em_macros.h>

using emscripten::val;

// The engine keeps its subsystems in singletons, so one module instance holds
// one application. JavaScript instantiates the module again for a second one.
static std::unique_ptr<JsApplication> gsApp;

EM_JS_DEPS(js_frontend, "$specialHTMLTargets,$GLFW,$Browser");

// The WebGPU surface looks its canvas up as "#canvas"; ours may have any id, or
// not be in the document yet.
EM_JS(void, UseModuleCanvas, (), { specialHTMLTargets["#canvas"] = Module["canvas"]; });

// GLFW listens for keys on the whole window and swallows Backspace and Tab, even
// while the player types into a text field of the page. Leave those events alone.
// (clang-format would take the JavaScript for C++ and break it.)
// clang-format off
EM_JS(void, IgnoreKeysTypedIntoThePage, (), {
    const fields = ['INPUT', 'TEXTAREA', 'SELECT'];
    const typing = ({ target }) => target && (target.isContentEditable || fields.includes(target.tagName));
    const listeners = { keydown: GLFW.onKeydown, keypress: GLFW.onKeyPress, keyup: GLFW.onKeyup };
    const added = [];
    for (const type in listeners) {
        const listener = listeners[type];
        window.removeEventListener(type, listener, true);
        // A release still goes through: the key may have been pressed in the game.
        const filtered = (event) => {
            if (type === 'keyup' || !typing(event)) listener(event);
        };
        window.addEventListener(type, filtered, true);
        added.push([type, filtered]);
    }
    Module['removeKeyListeners'] = () => {
        for (const [type, filtered] of added) window.removeEventListener(type, filtered, true);
    };
});
// clang-format on

// On WebGPU this waits for the browser to hand out a device, so the call returns
// a promise there (Asyncify); callers await it either way.
static void CreateApplication(val options) {
    UseModuleCanvas();
    gsApp = std::make_unique<JsApplication>(AppConfig{
        .windowTitle = "Atmospheric",
        .windowWidth = GetOr(options, "width", 800),
        .windowHeight = GetOr(options, "height", 600),
        .vsync = false,// the page paces the frames
        .windowSamples = GetOr(options, "antialias", false) ? 4 : 0,
        .enableAudio = true,
        // Neither can be used from JavaScript, and both take time in every frame.
        .enableImGui = false,
        .enableRmlUi = false,
        .preset = "3D",
    });
    IgnoreKeysTypedIntoThePage();
    gsApp->Start();
    if (GetOr(options, "antialias", false)) GraphicsSubsystem::Get()->renderer->screenSamples = 4;
}

static void DestroyApplication() {
    val::module_property("removeKeyListeners")();
    gsApp.reset();
}

static void Step(float dt, bool isDrawn) {
    gsApp->Step(dt, isDrawn);
}

static void Resize(int width, int height) {
    gsApp->Resize(width, height);
}

static bool IsWebGPU() {
    return GfxFactory::GetBackend() == GfxBackend::WebGPU;
}

// Files the engine reads by path (a glTF, its buffers and textures) are put into
// its in-memory file system first.
static void WriteFile(const std::string& path, uintptr_t data, size_t size) {
    FileSystem::Get().WriteFile(path, reinterpret_cast<const uint8_t*>(data), size);
}

EMSCRIPTEN_BINDINGS(atmospheric_core) {
    emscripten::value_array<glm::vec2>("vec2").element(&glm::vec2::x).element(&glm::vec2::y);
    emscripten::value_array<glm::vec3>("vec3").element(&glm::vec3::x).element(&glm::vec3::y).element(&glm::vec3::z);

    emscripten::function("createApplication", &CreateApplication);
    emscripten::function("destroyApplication", &DestroyApplication);
    emscripten::function("step", &Step);
    emscripten::function("resize", &Resize);
    emscripten::function("isWebGPU", &IsWebGPU);
    emscripten::function("writeFile", &WriteFile);
}

// The module is driven through the functions above; main has nothing to do, and
// the runtime stays alive after it returns.
int main() {
    return 0;
}
