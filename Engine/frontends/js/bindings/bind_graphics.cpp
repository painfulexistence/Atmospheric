#include "../js_application.hpp"
#include "Atmospheric/gfx_factory.hpp"
#include "Atmospheric/renderer.hpp"
#include "bindings.hpp"

using emscripten::val;

static Renderer& GetRenderer() {
    return *GraphicsSubsystem::Get()->renderer;
}

// ===== Textures =====
// Pixels are RGBA, 8 bits a channel, colours multiplied by their alpha.

static uint32_t CreateTexture(uintptr_t pixels, int width, int height, bool nearest) {
    return GfxFactory::UploadTexture2D(
               reinterpret_cast<const uint8_t*>(pixels),
               width,
               height,
               nearest ? TextureFilter::Nearest : TextureFilter::Linear
    )
        .id;
}

static void UpdateTexture(uint32_t id, uintptr_t pixels, int width, int height) {
    GfxFactory::UpdateTexture2D(TextureHandle(id), reinterpret_cast<const uint8_t*>(pixels), width, height);
}

static void DestroyTexture(uint32_t id) {
    GfxFactory::ReleaseTexture(TextureHandle(id));
}

// ===== Stage (see stage_drawable.hpp) =====

static uintptr_t ReserveDisplayList(size_t words) {
    return reinterpret_cast<uintptr_t>(JsApplication::Get()->GetStage()->Reserve(words));
}

static void CommitDisplayList(size_t words) {
    JsApplication::Get()->GetStage()->Commit(words);
}

static uint32_t CreateGeometry() {
    return JsApplication::Get()->GetStage()->CreateGeometry();
}

static void SetGeometry(
    uint32_t id, uintptr_t positions, uintptr_t uvs, size_t vertexCount, uintptr_t indices, size_t indexCount
) {
    const auto* p = reinterpret_cast<const glm::vec2*>(positions);
    const auto* t = reinterpret_cast<const glm::vec2*>(uvs);
    const auto* i = reinterpret_cast<const uint32_t*>(indices);
    StageGeometry geometry{ .positions = { p, p + vertexCount },
                            .uvs = { t, t + vertexCount },
                            .indices = { i, i + indexCount } };
    // Indices come from the page: a stray one must not read past the vertices.
    for (uint32_t index : geometry.indices) {
        if (index >= vertexCount) {
            ENGINE_LOG("Stage: geometry index {} is out of range ({} vertices)", index, vertexCount);
            geometry.indices.clear();
            break;
        }
    }
    JsApplication::Get()->GetStage()->SetGeometry(id, std::move(geometry));
}

static void DestroyGeometry(uint32_t id) {
    JsApplication::Get()->GetStage()->DestroyGeometry(id);
}

// ===== World rendering =====

static void SetClearColor(float r, float g, float b, float a) {
    GetRenderer().clearColor = glm::vec4(r, g, b, a);
}

static void SetSceneEnabled(bool enabled) {
    GetRenderer().sceneEnabled = enabled;
}

static void SetSky(val options) {
    auto* sky = GetRenderer().GetPass<SkyboxPass>();
    if (!sky) return;
    sky->skyColor = GetOr(options, "top", sky->skyColor);
    sky->horizonColor = GetOr(options, "horizon", sky->horizonColor);
}

static void SetPostProcess(val options) {
    if (auto* post = GetRenderer().GetPass<PostProcessPass>()) {
        post->tonemapEnabled = GetOr(options, "tonemap", post->tonemapEnabled);
        post->exposure = GetOr(options, "exposure", post->exposure);
        post->caEnabled = GetOr(options, "chromaticAberration", post->caEnabled);
        post->crtEnabled = GetOr(options, "crt", post->crtEnabled);
        post->vhsEnabled = GetOr(options, "vhs", post->vhsEnabled);
        post->vignetteEnabled = GetOr(options, "vignette", post->vignetteEnabled);
    }
    if (auto* bloom = GetRenderer().GetPass<BloomPass>()) {
        bloom->enabled = GetOr(options, "bloom", bloom->enabled);
        bloom->threshold = GetOr(options, "bloomThreshold", bloom->threshold);
        bloom->bloomStrength = GetOr(options, "bloomStrength", bloom->bloomStrength);
    }
}

// ===== Meshes and materials =====

static std::string NextAssetName() {
    static uint32_t count = 0;
    return fmt::format("js_asset_{}", ++count);
}

static uint32_t CreateCubeMesh(float size) {
    return AssetManager::Get().CreateCubeMesh(NextAssetName(), size).id;
}

static uint32_t CreateSphereMesh(float radius, int segments) {
    return AssetManager::Get().CreateSphereMesh(NextAssetName(), radius, segments).id;
}

static uint32_t CreatePlaneMesh(float width, float height) {
    return AssetManager::Get().CreatePlaneMesh(NextAssetName(), width, height).id;
}

static uint32_t CreateCapsuleMesh(float radius, float height) {
    return AssetManager::Get().CreateCapsuleMesh(NextAssetName(), radius, height).id;
}

// 0 when the file could not be read.
static uint32_t LoadGLTF(const std::string& path) {
    const MeshHandle mesh = AssetManager::Get().LoadGLTF(path);
    return mesh.IsValid() ? mesh.id : 0;
}

static uint32_t CreateMaterial(val options) {
    MaterialProps props;
    props.diffuse = GetOr(options, "color", glm::vec3(1.0f));
    props.roughnessFactor = GetOr(options, "roughness", 1.0f);
    props.metallicFactor = GetOr(options, "metallic", 0.0f);
    props.cullFaceEnabled = !GetOr(options, "doubleSided", false);
    props.baseMap = TextureHandle(GetOr(options, "map", 0u));
    props.normalMap = TextureHandle(GetOr(options, "normalMap", 0u));
    auto& assets = AssetManager::Get();
    return assets.GetMaterialHandle(assets.CreateMaterial(NextAssetName(), props)).id;
}

EMSCRIPTEN_BINDINGS(atmospheric_graphics) {
    emscripten::function("createTexture", &CreateTexture);
    emscripten::function("updateTexture", &UpdateTexture);
    emscripten::function("destroyTexture", &DestroyTexture);

    emscripten::function("reserveDisplayList", &ReserveDisplayList);
    emscripten::function("commitDisplayList", &CommitDisplayList);
    emscripten::function("createGeometry", &CreateGeometry);
    emscripten::function("setGeometry", &SetGeometry);
    emscripten::function("destroyGeometry", &DestroyGeometry);

    emscripten::function("setClearColor", &SetClearColor);
    emscripten::function("setSceneEnabled", &SetSceneEnabled);
    emscripten::function("setSky", &SetSky);
    emscripten::function("setPostProcess", &SetPostProcess);

    emscripten::function("createCubeMesh", &CreateCubeMesh);
    emscripten::function("createSphereMesh", &CreateSphereMesh);
    emscripten::function("createPlaneMesh", &CreatePlaneMesh);
    emscripten::function("createCapsuleMesh", &CreateCapsuleMesh);
    emscripten::function("loadGLTF", &LoadGLTF);
    emscripten::function("createMaterial", &CreateMaterial);

    emscripten::class_<CameraComponent>("CameraComponent")
        .function("yaw", &CameraComponent::Yaw)
        .function("pitch", &CameraComponent::Pitch)
        .function("setPerspective", &CameraComponent::SetPerspective)
        .function("setOrthographic", &CameraComponent::SetOrthographic)
        .function("setEyeDirection", &CameraComponent::SetEyeDirection)
        .function("getEyePosition", &CameraComponent::GetEyePosition)
        .function("getEyeDirection", &CameraComponent::GetEyeDirection);

    emscripten::class_<LightComponent>("LightComponent")
        .property("intensity", &LightComponent::intensity)
        .property("ambient", &LightComponent::ambient)
        .property("diffuse", &LightComponent::diffuse)
        .property("specular", &LightComponent::specular)
        .property("direction", &LightComponent::direction)
        .property("castShadow", &LightComponent::castShadow)
        .property("shadowDistance", &LightComponent::shadowDistance);
}
