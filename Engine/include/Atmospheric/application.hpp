#pragma once
#include "audio_subsystem.hpp"
#include "config.hpp"
#include "console_subsystem.hpp"
#include "game_object.hpp"
#include "graphics_subsystem.hpp"
#include "imgui.h"
#include "input_subsystem.hpp"
#include "layer.hpp"
#include "physics_subsystem_2d.hpp"
#include "physics_subsystem_3d.hpp"
#include "scene.hpp"
#include "scene_transition.hpp"

#include <memory>
#include <string>

// Forward declarations
class Window;
class GameObject;
class EditorLayer;
class VideoRecorder;
class AssetManager;
class RmlUiManager;
class AnimationSubsystem;
struct SceneBlueprint;
struct Prefab;

struct FrameData {
    FrameData(uint64_t number, float time, float deltaTime) {
        this->number = number;
        this->time = time;
        this->deltaTime = deltaTime;
    };
    uint64_t number;
    float time = 0.0f;
    float deltaTime = 0.0f;
};

struct AppConfig {
    std::string windowTitle = INIT_SCREEN_TITLE;
    int windowWidth = INIT_SCREEN_WIDTH;
    int windowHeight = INIT_SCREEN_HEIGHT;
    bool windowResizable = false;
    bool windowFloating = false;
    bool fullscreen = false;
    bool vsync = true;
    int windowSamples = 4;// MSAA of the window itself (UI edges); 0 = off. OpenGL only.
    bool enableAudio = true;
    bool enableImGui = true;// the editor of debug builds needs it
    bool enableRmlUi = true;
    bool enableGraphics3D = true;
    bool enablePhysics3D = true;
    float fixedTimeStep = FIXED_TIME_STEP;
    bool useDefaultTextures = false;
    bool useDefaultShaders = true;
    std::string preset = "3D";// "2D" | "3D"
    // Headless (server) mode: no window, no GL context, no ImGui/RmlUi, no
    // rendering. Run() drives Update() on a fixed tick (fixedTimeStep) until
    // Quit(). Simulation subsystems (physics, entity Tick, AddSubsystem<T>
    // subsystems) run as usual, so client and server share one Application.
    // Scenes loaded headless must not declare GPU resources. Window::Get()
    // returns nullptr — input is inert and window-dependent components are
    // the game's responsibility to avoid. Not supported on Emscripten.
    bool headless = false;
};

// Drives an automated "warm up → capture → quit" sequence so every example can
// be recorded headlessly by a batch script. Enabled and configured purely
// through environment variables (see Application::ParseAutoCaptureEnv):
//   AE_CAPTURE_DURATION  capture length in seconds (presence enables capture)
//   AE_CAPTURE_WARMUP    seconds to wait before capturing (lets the scene settle)
//   AE_CAPTURE_MODE      "video" (default) or "screenshot"
//   AE_CAPTURE_OUTPUT    output file path
struct AutoCaptureConfig {
    enum class Mode { Video, Screenshot };

    bool enabled = false;
    Mode mode = Mode::Video;
    float warmup = 3.0f;
    float duration = 10.0f;
    // Above 0, every frame is this many seconds after the one before it, however long
    // it took, and is updated and then drawn: the same run gives the same pictures.
    float timestep = 0.0f;
    std::string outputPath = "output/capture.mp4";
};

using EntityID = uint64_t;

class Application {
public:
    static Application* Get();
    const AppConfig& GetConfig() const {
        return _config;
    }

    explicit Application(AppConfig config = {});
    virtual ~Application();

    // Runs the app until it quits: Start(), then the window's own main loop.
    void Run();

    // Run() in two halves, for a host that owns the loop (the JavaScript
    // frontend steps the engine from the page's requestAnimationFrame).
    void Start();// initialise every subsystem, then OnInit()
    // Updates, renders and presents one frame. When the host knows that the picture
    // would be the same, it can leave out the drawing, and what is shown stays.
    void Step(float dt, bool isDrawn = true);

    void DestroyEntities();

    virtual void OnInit() {
    }// Load resources
    virtual void OnLoad() = 0;// Setup game objects (side effects)
    virtual void OnUpdate(float dt, float time) = 0;
    virtual void OnReload() {
    }// Reset game objects (side effects clean up and recreate)

    // Called just before a scene transition begins and just after the new scene is ready.
    // Override to customize the loading screen content (e.g. add a spinner or progress bar).
    // Base implementation fades a full-screen black overlay in and out via RmlUI.
    virtual void ShowLoadingScreen();
    virtual void HideLoadingScreen();

    uint64_t GetClock();

    GameObject* GetDefaultGameObject() {
        if (!_defaultGameObject) {
            _defaultGameObject = CreateGameObject();
            _defaultGameObject->SetName("__root__");
        }
        return _defaultGameObject;
    }

    // Takes ownership of a heap-allocated layer (callers pass `new T(...)`).
    void PushLayer(Layer* layer);

    const std::vector<std::unique_ptr<GameObject>>& GetEntities() const {
        return _entities;
    }
    // Subsystems are reached through their static locator (e.g.
    // GraphicsSubsystem::Get()), consistent with AssetManager/FileSystem/etc.
    // No per-Application accessors — there is exactly one way in.
    CameraComponent* GetMainCamera() {
        return mainCamera;
    }
    // Shared video recorder. Drives both the automated capture sequence and the
    // manual F2 toggle in EditorLayer; both operate on this single instance.
    VideoRecorder* GetRecorder() {
        return _recorder.get();
    }

#ifndef NDEBUG
    bool IsShowingImGui() const;
    void SetShowImGui(bool show);
#endif

    void ReloadScene();
    void GoScene(const std::string& sceneName, std::function<void()> onReady = nullptr);

    // Additively load a JSON scene (same format as GoScene / scene.json).
    // Creates a container GameObject named after the scene's "name" field and
    // parents it to __root__, then populates it with the scene's entities.
    // If a scene with the same name is already loaded it is replaced in place.
    // Sets GetLastLoadedScene() / GetEditorSceneError() when done.
    void AddScene(const std::string& json);

    // Destroy the named scene container and all its descendants.
    // No-op if the scene is not currently loaded.
    void UnloadScene(const std::string& name);

    // Returns a JSON array of the names of all currently loaded scenes
    // (i.e. direct children of __root__).
    std::string GetLoadedScenes() const;

    // Name of the scene most recently loaded by AddScene,
    // or "" if the last operation failed or no scene has been loaded yet.
    std::string GetLastLoadedScene() const;

    // Load a CSB (FlatBuffers binary) scene from a memory buffer.
    // Clears the current scene and creates GameObjects from the buffer.
    // Safe to call from any thread via DeferSpawn; designed for the JS editor
    // bridge but available on all platforms.
    void LoadEditorScene(const uint8_t* data, size_t len);

    // Last error from LoadEditorScene / AddScene, or "" on success.
    // Surfaced to the JS editor bridge via ae_get_scene_error().
    const std::string& GetEditorSceneError() const;

    GameObject* CreateGameObject(
        glm::vec3 position = glm::vec3(0.0f), glm::vec3 rotation = glm::vec3(0.0f), glm::vec3 scale = glm::vec3(1.0f)
    );

    GameObject* CreateGameObject(glm::vec2 position, float rotation = 0.0f);

    // Upload an imported Prefab's meshes and spawn a GameObject subtree
    // mirroring its node hierarchy, parented under `parent`. Meshes are
    // registered under "<baseName>#<i>". This is the Phase-2 (main-thread)
    // instantiation shared by every prefab format. Returns the spawned root.
    GameObject* Instantiate(const Prefab& prefab, GameObject* parent, const std::string& baseName);

    // Destroy a single GameObject and its whole subtree (children by `parent`
    // pointer), unregistering each object's components from the graphics/physics
    // servers as it dies. No-op if `go` is null. Counterpart to Instantiate for
    // callers that spawn and later remove a subtree themselves (e.g. a viewer
    // swapping the model on screen) without reloading the whole scene. Shared
    // AssetManager resources (meshes/materials/textures) are NOT freed here —
    // they are deduped and may be referenced elsewhere; use scene unload for
    // scene-scoped asset cleanup.
    void DestroyGameObject(GameObject* go);

    // Queue a factory lambda to run at the start of the next frame, outside any
    // entity-tick loop. The GameLayer tick loop itself tolerates CreateGameObject
    // mid-tick (index-based; appends get their first Tick the same frame), so
    // this is mainly for spawns that must NOT tick until next frame, or callers
    // inside other entity iterations (editor, custom layers).
    void DeferSpawn(std::function<void()> cmd);

    // Internal: clear all scene containers (children of __root__) without
    // touching __root__ itself or other persistent entities.
    void ClearScenes();

    // Internal: unload everything the current scene owns — its GameObjects,
    // registered cameras/lights, audio, physics bodies, and GPU assets — leaving
    // a blank slate for the next scene. Counterpart to UnloadScene(name), which
    // targets a single named scene. Clears _currentSceneName.
    void UnloadCurrentScene();

protected:
    // Subsystems are owned privately (see below) and reached from anywhere —
    // game code included — through their static locator, e.g.
    // GraphicsSubsystem::Get() / InputSubsystem::Get(), consistent with
    // AssetManager / FileSystem / Window.
    std::vector<Scene> scenes;
    CameraComponent* mainCamera = nullptr;
    LightComponent* mainLight = nullptr;

    void Quit();

    // For apps that build their world in code: start updating without a scene
    // file (GoScene and LoadEditorScene do this once their scene is loaded).
    void StartEmptyScene();

    float GetWindowTime();
    void SetWindowTime(float time);

    std::string GetWindowTitle();
    void SetWindowTitle(const std::string& title);

    template<typename T> std::shared_ptr<T> AddSubsystem() {
        static_assert(std::is_base_of<Subsystem, T>::value, "Type T must be a subclass of Subsystem");
        auto subsystem = std::make_shared<T>();
        _subsystems.push_back(subsystem);
        return subsystem;
    }

private:
    static Application* s_instance;

    void RegisterComponents();

    // Phase 2a: upload GPU resources declared in the blueprint.  Must run on the main thread.
    void LoadSceneResources(const SceneBlueprint& bp);
    // Phase 2b: create GameObjects + Components from resolved entity blueprints.
    void InstantiateScene(const SceneBlueprint& bp);

    AppConfig _config;

    // Every engine service is owned here as a unique_ptr and constructed in the
    // Application constructor in dependency order. Each type's static Get() is a
    // non-owning locator into these members — the single access path for the
    // whole codebase. Declaration order == construction order == reverse
    // destruction order: _window is first so it outlives every service that
    // touches the GL context it owns (graphics, assetManager, rmlUi).
    std::unique_ptr<Window> _window;
    std::unique_ptr<ConsoleSubsystem> _console;
    std::unique_ptr<InputSubsystem> _input;
    std::unique_ptr<AudioSubsystem> _audio;
    std::unique_ptr<GraphicsSubsystem> _graphics;
    std::unique_ptr<Physics3DSubsystem> _physics;
    std::unique_ptr<Physics2DSubsystem> _physics2D;
    std::unique_ptr<AnimationSubsystem> _animation;
    std::unique_ptr<AssetManager> _assetManager;
    std::unique_ptr<RmlUiManager> _rmlUi;
    std::vector<std::shared_ptr<Subsystem>> _subsystems;
    bool _initialized = false;

    uint64_t _clock = 0;
    uint16_t _sceneIndex = 0;
    std::string _currentSceneName;
    std::string _editorSceneError;
    std::string _lastLoadedScene;
    bool _sceneReady = false;
    // Sole owner of all game objects; observers hold raw GameObject*.
    std::vector<std::unique_ptr<GameObject>> _entities;// oldest first
    void EraseGameObjects(GameObject* top);// and all below it
    EntityID _nextEntityID = 0;
    GameObject* _defaultGameObject = nullptr;

    std::vector<std::unique_ptr<Layer>> _layers;
    std::vector<std::function<void()>> _spawnQueue;
    GameObject* _selectedEntity = nullptr;
#ifndef NDEBUG
    EditorLayer* _editorLayer = nullptr;
#endif

    void RunFrame(float currTime, float deltaTime);
    // Hands over to Render() what Update() has changed, while neither is running.
    void Publish();
    void Update(const FrameData& frame);
    void Render(
        const FrameData& frame
    );// TODO: Properly separate rendering and drawing logic if the backend supports command buffering
    void SyncTransformWithPhysics();

    // ─── Headless (server) mode ─────────────────────────────────────────
    // Fixed-tick Update()-only loop used by Run() when _config.headless.
    void HeadlessLoop();
    bool _headlessRunning = false;
    float _headlessTime = 0.0f;// seconds since Run(); GetWindowTime() fallback

    // ─── Loading screen / transition ────────────────────────────────────
    SceneTransition _transition;

    // ─── Automated capture ──────────────────────────────────────────────
    std::unique_ptr<VideoRecorder> _recorder;
    AutoCaptureConfig _autoCap;
    enum class CaptureState { Idle, Warmup, Capturing, Finishing, Done };
    CaptureState _capState = CaptureState::Idle;
    float _capPhaseStart = -1.0f;// window time when the current phase began
    int _screenshotIndex = 0;
    float _nextShotTime = 0.0f;

    void ParseAutoCaptureEnv();
    void UpdateAutoCapture();// state machine, ticked once per rendered frame
    void SaveScreenshot(const std::string& path);
};
