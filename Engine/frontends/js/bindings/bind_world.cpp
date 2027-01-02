#include "../js_application.hpp"
#include "Atmospheric/mesh_renderer_component.hpp"
#include "Atmospheric/physics_subsystem_3d.hpp"
#include "Atmospheric/transforms.hpp"
#include "bindings.hpp"

using emscripten::val;

static GameObject* Spawn(const glm::vec3& position, const glm::vec3& rotation, const glm::vec3& scale) {
    return JsApplication::Get()->CreateGameObject(position, rotation, scale);
}

static void Destroy(GameObject* go) {
    JsApplication::Get()->DestroyGameObject(go);
}

static void SetParent(GameObject* go, GameObject* parent) {
    go->SetParent(parent);
}

static void AddMesh(GameObject* go, uint32_t mesh, uint32_t material) {
    auto* renderer = go->GetComponent<MeshRendererComponent>();
    if (renderer) {
        renderer->SetMesh(MeshHandle(mesh));
    } else {
        go->AddMesh(MeshHandle(mesh));
        renderer = go->GetComponent<MeshRendererComponent>();
    }
    renderer->SetMaterial(MaterialHandle(material));
}

static LightComponent* AddLight(GameObject* go, val options) {
    LightProps props{};
    props.type =
        GetOr<std::string>(options, "type", "point") == "directional" ? LightType::Directional : LightType::Point;
    props.diffuse = GetOr(options, "color", glm::vec3(1.0f));
    props.ambient = GetOr(options, "ambient", glm::vec3(0.0f));
    props.specular = GetOr(options, "specular", props.diffuse);
    props.direction = GetOr(options, "direction", glm::vec3(0.0f, -1.0f, 0.0f));
    props.attenuation = GetOr(options, "attenuation", glm::vec3(1.0f, 0.09f, 0.032f));
    props.intensity = GetOr(options, "intensity", 1.0f);
    props.castShadow = GetOr(options, "castShadow", false);
    props.shadowDistance = GetOr(options, "shadowDistance", props.shadowDistance);
    go->AddLight(props);
    return go->GetComponent<LightComponent>();
}

static CameraComponent* AddCamera(GameObject* go, val options) {
    const auto size = Window::Get()->GetLogicalSize();
    CameraProps props;
    props.perspective.fieldOfView = GetOr(options, "fov", 60.0f);// degrees
    props.perspective.aspectRatio =
        GetOr(options, "aspect", static_cast<float>(size.width) / static_cast<float>(std::max(size.height, 1)));
    props.perspective.nearClip = GetOr(options, "near", 0.1f);
    props.perspective.farClip = GetOr(options, "far", 1000.0f);
    go->AddCamera(props);
    return go->GetComponent<CameraComponent>();
}

static RigidbodyComponent* AddRigidbody(GameObject* go, val options) {
    Shape shape{};
    const auto kind = GetOr<std::string>(options, "shape", "box");
    if (kind == "sphere") {
        shape.type = ShapeType::Sphere;
        shape.data.sphereData.radius = GetOr(options, "radius", 0.5f);
    } else if (kind == "capsule") {
        shape.type = ShapeType::Capsule;
        shape.data.capsuleData.radius = GetOr(options, "radius", 0.5f);
        shape.data.capsuleData.height = GetOr(options, "height", 1.0f);
    } else {
        shape.type = ShapeType::Cube;
        shape.data.cubeData.size = GetOr(options, "size", glm::vec3(1.0f));
    }
    auto* physics = Physics3DSubsystem::Get();

    RigidbodyProps props;
    props.shape = physics->GetCollider(physics->CreateCollider(shape));
    props.mass = GetOr(options, "mass", 1.0f);
    props.friction = GetOr(options, "friction", 1.0f);
    props.restitution = GetOr(options, "restitution", 0.0f);
    props.linearDamping = GetOr(options, "linearDamping", 0.0f);
    props.angularDamping = GetOr(options, "angularDamping", 0.0f);
    props.linearFactor = GetOr(options, "linearFactor", glm::vec3(1.0f));
    props.angularFactor = GetOr(options, "angularFactor", glm::vec3(1.0f));
    props.useGravity = GetOr(options, "gravity", true);
    props.isKinematic = GetOr(options, "kinematic", false);
    go->AddRigidbody(props);
    return go->GetComponent<RigidbodyComponent>();
}

// Where JavaScript finds the place of an object: nine floats for position, rotation
// and scale, and the state to note a change in (see transforms.hpp).
static uintptr_t GetPlace(GameObject* go) {
    return reinterpret_cast<uintptr_t>(Transforms::Get().GetPlace(go->GetRow()));
}
static uintptr_t GetTransformState(GameObject* go) {
    return reinterpret_cast<uintptr_t>(Transforms::Get().GetState(go->GetRow()));
}
static uintptr_t GetTransformsChangedFlag() {
    return reinterpret_cast<uintptr_t>(Transforms::Get().GetChangedFlag());
}

static glm::vec3 GetWorldPosition(GameObject* go) {
    return glm::vec3(go->GetTransform()[3]);
}

static glm::mat4 GetViewProjection() {
    auto* camera = GraphicsSubsystem::Get()->GetMainCamera();
    return camera ? camera->GetProjectionMatrix() * camera->GetViewMatrix() : glm::mat4(1.0f);
}

// Where a point of the world is on the canvas, in pixels from the top left. The
// third number is its depth: above 1, it is behind the camera or too far.
static glm::vec3 WorldToScreen(const glm::vec3& point) {
    const auto size = Window::Get()->GetLogicalSize();
    const glm::vec4 clip = GetViewProjection() * glm::vec4(point, 1.0f);
    if (clip.w <= 0.0f) return glm::vec3(0.0f, 0.0f, 2.0f);
    const glm::vec3 ndc = glm::vec3(clip) / clip.w;
    return glm::vec3((ndc.x + 1.0f) * 0.5f * size.width, (1.0f - ndc.y) * 0.5f * size.height, ndc.z);
}

// The other way: where a pixel of the canvas lies on the camera's near (depth -1)
// to far (depth 1) plane. Two of them make the ray under the pointer.
static glm::vec3 ScreenToWorld(const glm::vec3& point) {
    const auto size = Window::Get()->GetLogicalSize();
    const glm::vec4 ndc(point.x / size.width * 2.0f - 1.0f, 1.0f - point.y / size.height * 2.0f, point.z, 1.0f);
    const glm::vec4 world = glm::inverse(GetViewProjection()) * ndc;
    return glm::vec3(world) / world.w;
}

// Collisions are found in the middle of a physics step, where destroying an
// object is not safe. They are kept here and handed out after the step.
static std::vector<std::pair<GameObject*, GameObject*>> gsCollisions;

static void ReportCollisions(GameObject* go) {
    go->SetCollisionCallback([go](GameObject* other) { gsCollisions.emplace_back(go, other); });
}

// Calls `report(go, other)` for every collision since the last call. Listeners
// run after all of them were read, so they may destroy either object.
static void TakeCollisions(val report) {
    for (const auto& [go, other] : gsCollisions)
        report(reinterpret_cast<uintptr_t>(go), reinterpret_cast<uintptr_t>(other));
    gsCollisions.clear();
}

static uintptr_t GetAddress(GameObject* go) {
    return reinterpret_cast<uintptr_t>(go);
}

EMSCRIPTEN_BINDINGS(atmospheric_world) {
    using emscripten::allow_raw_pointers;

    // Bind accessors as member pointers, so a changed C++ signature changes the
    // binding or stops compiling (see frontends/lua/bindings/README.md).
    emscripten::class_<GameObject>("GameObject")
        .property("position", &GameObject::GetPosition, &GameObject::SetPosition)
        .property("rotation", &GameObject::GetRotation, &GameObject::SetRotation)
        .property("scale", &GameObject::GetScale, &GameObject::SetScale)
        .property("velocity", &GameObject::GetVelocity, &GameObject::SetVelocity)
        .property("isActive", &GameObject::IsActive, &GameObject::SetActive)
        .function("setName", &GameObject::SetName)
        .function("setPhysicsActivated", &GameObject::SetPhysicsActivated)
        .function("getWorldPosition", &GetWorldPosition, allow_raw_pointers())
        .function("getPlace", &GetPlace, allow_raw_pointers())
        .function("getTransformState", &GetTransformState, allow_raw_pointers())
        .function("getAddress", &GetAddress, allow_raw_pointers())
        .function("setParent", &SetParent, allow_raw_pointers())
        .function("addMesh", &AddMesh, allow_raw_pointers())
        .function("addLight", &AddLight, allow_raw_pointers())
        .function("addCamera", &AddCamera, allow_raw_pointers())
        .function("addRigidbody", &AddRigidbody, allow_raw_pointers())
        .function("reportCollisions", &ReportCollisions, allow_raw_pointers());

    emscripten::function("spawn", &Spawn, allow_raw_pointers());
    emscripten::function("destroy", &Destroy, allow_raw_pointers());
    emscripten::function("getTransformsChangedFlag", &GetTransformsChangedFlag);
    emscripten::function("takeCollisions", &TakeCollisions);
    emscripten::function("worldToScreen", &WorldToScreen);
    emscripten::function("screenToWorld", &ScreenToWorld);
}
