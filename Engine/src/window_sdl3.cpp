#include "window.hpp"
#include <SDL3/SDL.h>
#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#endif
#include "backends/imgui_impl_opengl3.h"
#include "backends/imgui_impl_sdl3.h"
#include "console_subsystem.hpp"

// Define AE_GL_DEBUG_PROBES at build time to log any sticky GL errors at
// frame-loop boundaries. Useful for chasing INVALID_OPERATION on GLES3 ports
// where the offending call lies outside any renderer pass.
#ifdef AE_GL_DEBUG_PROBES
#define AE_GL_PROBE(name)                                                                   \
    do {                                                                                    \
        GLenum _e;                                                                          \
        while ((_e = glGetError()) != GL_NO_ERROR)                                          \
            ConsoleSubsystem::Get()->Error(fmt::format("GL probe [{}]: 0x{:x}", name, _e)); \
    } while (0)
#else
#define AE_GL_PROBE(name) ((void)0)
#endif

static int ConvertToSdlKey(Key key) {
    switch (key) {
    case Key::UP:
        return SDL_SCANCODE_UP;
    case Key::RIGHT:
        return SDL_SCANCODE_RIGHT;
    case Key::LEFT:
        return SDL_SCANCODE_LEFT;
    case Key::DOWN:
        return SDL_SCANCODE_DOWN;
    case Key::Num1:
        return SDL_SCANCODE_1;
    case Key::Num2:
        return SDL_SCANCODE_2;
    case Key::Num3:
        return SDL_SCANCODE_3;
    case Key::Num4:
        return SDL_SCANCODE_4;
    case Key::Num5:
        return SDL_SCANCODE_5;
    case Key::Num6:
        return SDL_SCANCODE_6;
    case Key::Num7:
        return SDL_SCANCODE_7;
    case Key::Num8:
        return SDL_SCANCODE_8;
    case Key::Num9:
        return SDL_SCANCODE_9;
    case Key::Num0:
        return SDL_SCANCODE_0;
    case Key::Q:
        return SDL_SCANCODE_Q;
    case Key::W:
        return SDL_SCANCODE_W;
    case Key::E:
        return SDL_SCANCODE_E;
    case Key::R:
        return SDL_SCANCODE_R;
    case Key::T:
        return SDL_SCANCODE_T;
    case Key::Y:
        return SDL_SCANCODE_Y;
    case Key::U:
        return SDL_SCANCODE_U;
    case Key::I:
        return SDL_SCANCODE_I;
    case Key::O:
        return SDL_SCANCODE_O;
    case Key::P:
        return SDL_SCANCODE_P;
    case Key::A:
        return SDL_SCANCODE_A;
    case Key::S:
        return SDL_SCANCODE_S;
    case Key::D:
        return SDL_SCANCODE_D;
    case Key::F:
        return SDL_SCANCODE_F;
    case Key::G:
        return SDL_SCANCODE_G;
    case Key::H:
        return SDL_SCANCODE_H;
    case Key::J:
        return SDL_SCANCODE_J;
    case Key::K:
        return SDL_SCANCODE_K;
    case Key::L:
        return SDL_SCANCODE_L;
    case Key::Z:
        return SDL_SCANCODE_Z;
    case Key::X:
        return SDL_SCANCODE_X;
    case Key::C:
        return SDL_SCANCODE_C;
    case Key::V:
        return SDL_SCANCODE_V;
    case Key::B:
        return SDL_SCANCODE_B;
    case Key::N:
        return SDL_SCANCODE_N;
    case Key::M:
        return SDL_SCANCODE_M;
    case Key::ESCAPE:
        return SDL_SCANCODE_ESCAPE;
    case Key::ENTER:
        return SDL_SCANCODE_RETURN;
    case Key::SPACE:
        return SDL_SCANCODE_SPACE;
    default:
        return SDL_SCANCODE_UNKNOWN;
    }
}

static Key ConvertFromSdlKey(int key) {
    switch (key) {
    case SDL_SCANCODE_UP:
        return Key::UP;
    case SDL_SCANCODE_RIGHT:
        return Key::RIGHT;
    case SDL_SCANCODE_LEFT:
        return Key::LEFT;
    case SDL_SCANCODE_DOWN:
        return Key::DOWN;
    case SDL_SCANCODE_1:
        return Key::Num1;
    case SDL_SCANCODE_2:
        return Key::Num2;
    case SDL_SCANCODE_3:
        return Key::Num3;
    case SDL_SCANCODE_4:
        return Key::Num4;
    case SDL_SCANCODE_5:
        return Key::Num5;
    case SDL_SCANCODE_6:
        return Key::Num6;
    case SDL_SCANCODE_7:
        return Key::Num7;
    case SDL_SCANCODE_8:
        return Key::Num8;
    case SDL_SCANCODE_9:
        return Key::Num9;
    case SDL_SCANCODE_0:
        return Key::Num0;
    case SDL_SCANCODE_Q:
        return Key::Q;
    case SDL_SCANCODE_W:
        return Key::W;
    case SDL_SCANCODE_E:
        return Key::E;
    case SDL_SCANCODE_R:
        return Key::R;
    case SDL_SCANCODE_T:
        return Key::T;
    case SDL_SCANCODE_Y:
        return Key::Y;
    case SDL_SCANCODE_U:
        return Key::U;
    case SDL_SCANCODE_I:
        return Key::I;
    case SDL_SCANCODE_O:
        return Key::O;
    case SDL_SCANCODE_P:
        return Key::P;
    case SDL_SCANCODE_A:
        return Key::A;
    case SDL_SCANCODE_S:
        return Key::S;
    case SDL_SCANCODE_D:
        return Key::D;
    case SDL_SCANCODE_F:
        return Key::F;
    case SDL_SCANCODE_G:
        return Key::G;
    case SDL_SCANCODE_H:
        return Key::H;
    case SDL_SCANCODE_J:
        return Key::J;
    case SDL_SCANCODE_K:
        return Key::K;
    case SDL_SCANCODE_L:
        return Key::L;
    case SDL_SCANCODE_Z:
        return Key::Z;
    case SDL_SCANCODE_X:
        return Key::X;
    case SDL_SCANCODE_C:
        return Key::C;
    case SDL_SCANCODE_V:
        return Key::V;
    case SDL_SCANCODE_B:
        return Key::B;
    case SDL_SCANCODE_N:
        return Key::N;
    case SDL_SCANCODE_M:
        return Key::M;
    case SDL_SCANCODE_ESCAPE:
        return Key::ESCAPE;
    case SDL_SCANCODE_RETURN:
        return Key::ENTER;
    case SDL_SCANCODE_SPACE:
        return Key::SPACE;
    default:
        return Key::UNKNOWN;
    }
}

Window* Window::_instance = nullptr;

Window::Window(WindowProps props) {
    if (_instance != nullptr) {
        throw std::runtime_error("Window is already initialized!");
    }
    if (!SDL_Init(SDL_INIT_VIDEO)) {
        SDL_Log("SDL could not initialize! Error: %s\n", SDL_GetError());
    }
#if defined(__EMSCRIPTEN__) || defined(ANDROID) || (defined(__APPLE__) && TARGET_OS_IOS)
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, 3);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, 0);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_ES);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_FLAGS, 0);
#else
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, 4);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, 1);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_CORE);
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_FLAGS, SDL_GL_CONTEXT_FORWARD_COMPATIBLE_FLAG | SDL_GL_CONTEXT_DEBUG_FLAG);
#endif
    SDL_GL_SetAttribute(SDL_GL_DOUBLEBUFFER, 1);
    SDL_GL_SetAttribute(SDL_GL_DEPTH_SIZE, 24);
    SDL_GL_SetAttribute(SDL_GL_STENCIL_SIZE, 8);

    SDL_WindowFlags windowFlags = SDL_WINDOW_OPENGL | SDL_WINDOW_HIGH_PIXEL_DENSITY;
#if !defined(ANDROID)
    windowFlags |= SDL_WINDOW_ALWAYS_ON_TOP;
#endif
    _internal = SDL_CreateWindow(props.title.c_str(), props.width, props.height, windowFlags);
    if (!_internal) {
        SDL_Log("SDL could not create window! Error: %s\n", SDL_GetError());
    }

    auto window = static_cast<SDL_Window*>(_internal);
    SDL_GLContext context = SDL_GL_CreateContext(window);
    if (!context) {
        SDL_Log("SDL_GL_CreateContext failed: %s\n", SDL_GetError());
    }
    SDL_GL_MakeCurrent(window, context);
    SDL_GL_SetSwapInterval(props.vsync ? 1 : 0);
    SDL_CaptureMouse(true);

    _instance = this;
}

Window::~Window() {
    SDL_GL_DestroyContext(SDL_GL_GetCurrentContext());
    SDL_DestroyWindow(static_cast<SDL_Window*>(_internal));
    SDL_Quit();
    if (_instance == this) {
        _instance = nullptr;
    }
}

void Window::Init() {
}

void* Window::GetProcAddress() {
    return reinterpret_cast<void*>(SDL_GL_GetProcAddress);
}

void Window::InitImGui() {
    IMGUI_CHECKVERSION();

    ImGui::CreateContext();
    ImGui_ImplSDL3_InitForOpenGL(static_cast<SDL_Window*>(_internal), SDL_GL_GetCurrentContext());
#if defined(__EMSCRIPTEN__) || defined(ANDROID) || (defined(__APPLE__) && TARGET_OS_IOS)
    ImGui_ImplOpenGL3_Init("#version 300 es");
#else
    ImGui_ImplOpenGL3_Init("#version 410");
#endif

    ImGui::StyleColorsDark();
}

void Window::BeginImGuiFrame() {
    AE_GL_PROBE("BeginImGuiFrame entry");
    ImGui_ImplOpenGL3_NewFrame();
    ImGui_ImplSDL3_NewFrame();
    ImGui::NewFrame();
    AE_GL_PROBE("BeginImGuiFrame exit");
}

void Window::EndImGuiFrame() {
    AE_GL_PROBE("EndImGuiFrame entry");
    ImGui::Render();
    // Even with nothing to draw this reads back the state of OpenGL, and in a browser
    // every such question waits until the GPU is done with the whole frame.
    ImDrawData* drawData = ImGui::GetDrawData();
    if (drawData->CmdListsCount > 0) ImGui_ImplOpenGL3_RenderDrawData(drawData);
    AE_GL_PROBE("EndImGuiFrame exit");
}

void Window::DeinitImGui() {
    ImGui_ImplOpenGL3_Shutdown();
    ImGui_ImplSDL3_Shutdown();
    ImGui::DestroyContext();
}

void Window::MainLoop(std::function<void(float, float)> callback) {
    struct LoopContext {
        std::function<void(float, float)> callback;
        float lastTime;
        float deltaTime;
        Window* window;
    };

    auto loop = [](LoopContext& ctx) {
        SDL_Event event;
        while (SDL_PollEvent(&event)) {
            ImGui_ImplSDL3_ProcessEvent(&event);
            switch (event.type) {
            case SDL_EVENT_QUIT:
                ctx.window->Close();
                break;
            case SDL_EVENT_WINDOW_RESIZED:
                for (auto [id, callback] : ctx.window->_framebufferResizeCallbacks) {
                    callback(event.window.data1, event.window.data2);
                }
                break;
            case SDL_EVENT_WINDOW_MOUSE_ENTER:
                for (auto [id, callback] : ctx.window->_mouseEnterCallbacks) {
                    callback();
                }
                break;
            case SDL_EVENT_WINDOW_MOUSE_LEAVE:
                for (auto [id, callback] : ctx.window->_mouseLeaveCallbacks) {
                    callback();
                }
                break;
            case SDL_EVENT_MOUSE_MOTION:
                for (auto [id, callback] : ctx.window->_mouseMoveCallbacks) {
                    callback(event.motion.x, event.motion.y);
                }
                break;
            case SDL_EVENT_KEY_DOWN:
                for (auto [id, callback] : ctx.window->_keyPressCallbacks) {
                    callback(ConvertFromSdlKey(event.key.scancode), event.key.mod);
                }
                break;
            case SDL_EVENT_KEY_UP:
                for (auto [id, callback] : ctx.window->_keyReleaseCallbacks) {
                    callback(ConvertFromSdlKey(event.key.scancode), event.key.mod);
                }
                break;
            case SDL_EVENT_FINGER_DOWN:
            case SDL_EVENT_FINGER_MOTION:
            case SDL_EVENT_FINGER_UP:
            case SDL_EVENT_FINGER_CANCELED: {
                // tfinger.x/y are normalized [0,1] across the window; deliver
                // physical pixels to match GetMousePosition()'s space. A canceled
                // finger (palm rejection, gesture takeover) is reported as up so
                // listeners never leak a stuck contact.
                const ImageSize size = ctx.window->GetPhysicalSize();
                const auto fingerId = static_cast<int64_t>(event.tfinger.fingerID);
                const float x = event.tfinger.x * static_cast<float>(size.width);
                const float y = event.tfinger.y * static_cast<float>(size.height);
                const auto& callbacks = (event.type == SDL_EVENT_FINGER_DOWN)     ? ctx.window->_touchDownCallbacks
                                        : (event.type == SDL_EVENT_FINGER_MOTION) ? ctx.window->_touchMoveCallbacks
                                                                                  : ctx.window->_touchUpCallbacks;
                for (auto [id, callback] : callbacks) {
                    callback(fingerId, x, y);
                }
                break;
            }
            }
        }

        float currTime = ctx.window->GetTime();
        ctx.deltaTime = currTime - ctx.lastTime;
        ctx.lastTime = currTime;

        ctx.window->BeginImGuiFrame();
        AE_GL_PROBE("after BeginImGuiFrame");
        ctx.callback(currTime, ctx.deltaTime);
        AE_GL_PROBE("after callback");
        ctx.window->EndImGuiFrame();
        AE_GL_PROBE("after EndImGuiFrame");

#if defined(__APPLE__) && TARGET_OS_IOS
        // SDL3 iOS GLES requires the view's framebuffer + renderbuffer to be bound before swap.
        {
            SDL_PropertiesID props = SDL_GetWindowProperties(static_cast<SDL_Window*>(ctx.window->_internal));
            Sint64 fb = SDL_GetNumberProperty(props, SDL_PROP_WINDOW_UIKIT_OPENGL_FRAMEBUFFER_NUMBER, 0);
            Sint64 rb = SDL_GetNumberProperty(props, SDL_PROP_WINDOW_UIKIT_OPENGL_RENDERBUFFER_NUMBER, 0);
            glBindFramebuffer(GL_FRAMEBUFFER, static_cast<GLuint>(fb));
            glBindRenderbuffer(GL_RENDERBUFFER, static_cast<GLuint>(rb));
        }
#endif

        SDL_GL_SwapWindow(static_cast<SDL_Window*>(ctx.window->_internal));
        AE_GL_PROBE("after SwapWindow");
    };

    LoopContext ctx = { callback, GetTime(), 0, this };
#ifdef __EMSCRIPTEN__
    static LoopContext* ctxPtr = &ctx;
    auto em_callback = [](void* arg) {
        auto ctx = *static_cast<LoopContext*>(arg);
        SDL_Event event;
        while (SDL_PollEvent(&event)) {
            // TODO: implement event handling
            ImGui_ImplSDL3_ProcessEvent(&event);
        }

        float currTime = ctx.window->GetTime();
        ctx.deltaTime = currTime - ctx.lastTime;
        ctx.lastTime = currTime;

        ctx.callback(currTime, ctx.deltaTime);

        SDL_GL_SwapWindow(static_cast<SDL_Window*>(ctx.window->_internal));
    };
    emscripten_set_main_loop_arg(em_callback, ctxPtr, 0, true);
#elif defined(__APPLE__) && TARGET_OS_IOS
    // Hand the per-frame work to SDL via CADisplayLink. SDL automatically
    // pauses the animation callback on background and resumes on foreground,
    // so we never touch GL while the context is suspended.
    // MainLoop returns; UIApplicationMain drives the run-loop.
    static LoopContext s_ctx = ctx;
    static auto s_loop = loop;
    SDL_SetiOSAnimationCallback(
        static_cast<SDL_Window*>(_internal),
        1,
        [](void* userdata) { s_loop(*static_cast<LoopContext*>(userdata)); },
        &s_ctx
    );
#else
    while (_isRunning) {
        loop(ctx);
    }
#endif
}

void Window::SwapBuffers() {
    SDL_GL_SwapWindow(static_cast<SDL_Window*>(_internal));
}

void Window::ToggleFullscreen() {
}

void Window::Close() {
    _isRunning = false;
}

std::string Window::GetTitle() {
#ifdef __EMSCRIPTEN__
    return std::string("Atmospheric Engine");
#else
    return std::string(SDL_GetWindowTitle(static_cast<SDL_Window*>(_internal)));
#endif
}

void Window::SetTitle(const std::string& title) {
#ifdef __EMSCRIPTEN__
    return;
#else
    SDL_SetWindowTitle(static_cast<SDL_Window*>(_internal), title.c_str());
#endif
}

float Window::GetTime() {
    return static_cast<float>(SDL_GetTicks())
           * 0.001f;// Note that glfwGetTime() only starts to calculate time after the window is created;
}

void Window::SetTime(double time) {
    ENGINE_LOG("SetTime is not implemented");
}

void Window::SetClipboardText(const std::string& text) {
    SDL_SetClipboardText(text.c_str());
}

std::string Window::GetClipboardText() {
    if (SDL_HasClipboardText()) {
        char* text = SDL_GetClipboardText();
        std::string result(text);
        SDL_free(text);
        return result;
    }
    return "";
}

void Window::SetMouseCursor(const std::string& cursorName) {
    SDL_SystemCursor id = SDL_SYSTEM_CURSOR_DEFAULT;
    if (cursorName == "move")
        id = SDL_SYSTEM_CURSOR_MOVE;
    else if (cursorName == "pointer")
        id = SDL_SYSTEM_CURSOR_POINTER;
    else if (cursorName == "resize")
        id = SDL_SYSTEM_CURSOR_NWSE_RESIZE;// Approximate
    else if (cursorName == "cross")
        id = SDL_SYSTEM_CURSOR_CROSSHAIR;
    else if (cursorName == "text")
        id = SDL_SYSTEM_CURSOR_TEXT;
    else if (cursorName == "wait")
        id = SDL_SYSTEM_CURSOR_WAIT;
    else if (cursorName == "help")
        id = SDL_SYSTEM_CURSOR_WAIT;// SDL doesn't have help cursor?

    SDL_Cursor* cursor = SDL_CreateSystemCursor(id);
    SDL_SetCursor(cursor);
    // Note: SDL_CreateSystemCursor returns a new cursor that should be freed,
    // but SDL_SetCursor doesn't take ownership.
    // However, for system cursors, we might want to cache them or just leak them if they are few.
    // Ideally we should cache them in the Window class.
    // For now, to avoid complexity, I'll just create and leak or rely on SDL's behavior?
    // SDL3 docs say: "The cursor must be freed with SDL_DestroyCursor() when it is no longer needed."
    // If we set it, we can destroy the *previous* one if we tracked it.
    // But since we are creating standard system cursors, maybe we should cache them.

    // Let's just implement a simple cache in the function for now to avoid leaking.
    static std::unordered_map<std::string, SDL_Cursor*> gcursorCache;
    if (gcursorCache.find(cursorName) == gcursorCache.end()) {
        gcursorCache[cursorName] = cursor;
    } else {
        // If we already had it, we just created a duplicate, so destroy the new one and use cached
        SDL_DestroyCursor(cursor);
        cursor = gcursorCache[cursorName];
        SDL_SetCursor(cursor);
    }
}

ImageSize Window::GetLogicalSize() {
    int width, height;
    SDL_GetWindowSize(static_cast<SDL_Window*>(_internal), &width, &height);
    return ImageSize(width, height);
}

ImageSize Window::GetPhysicalSize() {
    int width, height;
    SDL_GetWindowSizeInPixels(static_cast<SDL_Window*>(_internal), &width, &height);
    return ImageSize(width, height);
}

glm::vec2 Window::GetDPI() {
    auto fb = GetPhysicalSize();
    auto lp = GetLogicalSize();
    float sx = (lp.width > 0) ? static_cast<float>(fb.width) / static_cast<float>(lp.width) : 1.0f;
    float sy = (lp.height > 0) ? static_cast<float>(fb.height) / static_cast<float>(lp.height) : 1.0f;
    return glm::vec2(sx, sy);
}

glm::vec2 Window::GetMousePosition() {
    float gx, gy;
    SDL_GetGlobalMouseState(&gx, &gy);
    int wx, wy;
    SDL_GetWindowPosition(static_cast<SDL_Window*>(_internal), &wx, &wy);
    glm::vec2 scale = GetDPI();
    return glm::vec2((gx - wx) * scale.x, (gy - wy) * scale.y);
}

// TODO: implement mouse button state
bool Window::GetMouseButtonState() {
    return SDL_GetMouseState(nullptr, nullptr) & SDL_BUTTON_LMASK;
}

void Window::SetRelativeMouseMode(bool enabled) {
    // SDL3 folds cursor-hide + window-lock + relative motion reporting into one
    // call (SDL2's SDL_SetRelativeMouseMode, renamed and now window-scoped).
    SDL_SetWindowRelativeMouseMode(static_cast<SDL_Window*>(_internal), enabled);
    _relativeMouse = enabled;
}

bool Window::IsRelativeMouseMode() const {
    return _relativeMouse;
}

glm::vec2 Window::GetMouseDelta() {
    // Accumulated motion since the previous call — meaningful in relative mode.
    float dx = 0.0f, dy = 0.0f;
    SDL_GetRelativeMouseState(&dx, &dy);
    return glm::vec2(dx, dy);
}

bool Window::GetKeyDown(Key key) {
    int sdlKey = ConvertToSdlKey(key);
    if (sdlKey == SDL_SCANCODE_UNKNOWN) {
        return false;
    }
    return SDL_GetKeyboardState(nullptr)[sdlKey];
}

bool Window::GetKeyUp(Key key) {
    int sdlKey = ConvertToSdlKey(key);
    if (sdlKey == SDL_SCANCODE_UNKNOWN) {
        return false;
    }
    return !SDL_GetKeyboardState(nullptr)[sdlKey];
}

KeyState Window::GetKeyState(Key key) {
    int sdlKey = ConvertToSdlKey(key);
    if (sdlKey == SDL_SCANCODE_UNKNOWN) {
        return KeyState::UNKNOWN;
    }
    bool pressed = SDL_GetKeyboardState(nullptr)[sdlKey];
    return pressed ? KeyState::PRESSED : KeyState::RELEASED;
}

WindowEventCallbackID Window::AddMouseMoveCallback(MouseMoveCallback callback) {
    _mouseMoveCallbacks[_nextCallbackID] = callback;
    return _nextCallbackID++;
}

WindowEventCallbackID Window::AddMouseEnterCallback(MouseEnterCallback callback) {
    _mouseEnterCallbacks[_nextCallbackID] = callback;
    return _nextCallbackID++;
}

WindowEventCallbackID Window::AddMouseLeaveCallback(MouseLeaveCallback callback) {
    _mouseLeaveCallbacks[_nextCallbackID] = callback;
    return _nextCallbackID++;
}

WindowEventCallbackID Window::AddKeyPressCallback(KeyPressCallback callback) {
    _keyPressCallbacks[_nextCallbackID] = callback;
    return _nextCallbackID++;
}

WindowEventCallbackID Window::AddKeyReleaseCallback(KeyReleaseCallback callback) {
    _keyReleaseCallbacks[_nextCallbackID] = callback;
    return _nextCallbackID++;
}

WindowEventCallbackID Window::AddViewportResizeCallback(ViewportResizeCallback callback) {
    _viewportResizeCallbacks[_nextCallbackID] = callback;
    return _nextCallbackID++;
}

WindowEventCallbackID Window::AddFramebufferResizeCallback(FramebufferResizeCallback callback) {
    _framebufferResizeCallbacks[_nextCallbackID] = callback;
    return _nextCallbackID++;
}

WindowEventCallbackID Window::AddTouchDownCallback(TouchCallback callback) {
    _touchDownCallbacks[_nextCallbackID] = callback;
    return _nextCallbackID++;
}

WindowEventCallbackID Window::AddTouchMoveCallback(TouchCallback callback) {
    _touchMoveCallbacks[_nextCallbackID] = callback;
    return _nextCallbackID++;
}

WindowEventCallbackID Window::AddTouchUpCallback(TouchCallback callback) {
    _touchUpCallbacks[_nextCallbackID] = callback;
    return _nextCallbackID++;
}

void Window::RemoveMouseMoveCallback(WindowEventCallbackID id) {
    _mouseMoveCallbacks.erase(id);
}

void Window::RemoveMouseEnterCallback(WindowEventCallbackID id) {
    _mouseEnterCallbacks.erase(id);
}

void Window::RemoveMouseLeaveCallback(WindowEventCallbackID id) {
    _mouseLeaveCallbacks.erase(id);
}

void Window::RemoveKeyPressCallback(WindowEventCallbackID id) {
    _keyPressCallbacks.erase(id);
}

void Window::RemoveKeyReleaseCallback(WindowEventCallbackID id) {
    _keyReleaseCallbacks.erase(id);
}

void Window::RemoveViewportResizeCallback(WindowEventCallbackID id) {
    _viewportResizeCallbacks.erase(id);
}

void Window::RemoveFramebufferResizeCallback(WindowEventCallbackID id) {
    _framebufferResizeCallbacks.erase(id);
}

void Window::RemoveTouchDownCallback(WindowEventCallbackID id) {
    _touchDownCallbacks.erase(id);
}

void Window::RemoveTouchMoveCallback(WindowEventCallbackID id) {
    _touchMoveCallbacks.erase(id);
}

void Window::RemoveTouchUpCallback(WindowEventCallbackID id) {
    _touchUpCallbacks.erase(id);
}

void Window::RemoveAllEventCallbacks() {
    _mouseMoveCallbacks.clear();
    _mouseEnterCallbacks.clear();
    _mouseLeaveCallbacks.clear();
    _keyPressCallbacks.clear();
    _keyReleaseCallbacks.clear();
    _viewportResizeCallbacks.clear();
    _framebufferResizeCallbacks.clear();
    _touchDownCallbacks.clear();
    _touchMoveCallbacks.clear();
    _touchUpCallbacks.clear();
}

bool Window::IsWebGPUAvailable() {
    return false;// WebGPU is a browser-only API; always false on native platforms.
}

GfxBackend Window::GetActiveBackend() {
    // Target is WebGPU (via Dawn). Falls back to OpenGL inside GfxFactory::Init()
    // until Dawn is integrated.
    return GfxBackend::WebGPU;
}