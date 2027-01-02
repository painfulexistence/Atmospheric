#include "mesh_renderer_component.hpp"
#include "application.hpp"
#include "asset_manager.hpp"
#include "game_object.hpp"
#include "material.hpp"
#include "mesh.hpp"

MeshRendererComponent::MeshRendererComponent(GameObject* gameObject, MeshHandle mesh) {
    this->_mesh = mesh;
}

MeshRendererComponent::~MeshRendererComponent() {
}

std::string MeshRendererComponent::GetName() const {
    // Display name for the ImGui inspector — drops the "Component" suffix, matching
    // ShapeRendererComponent etc. (the class/scene-type keeps it).
    return std::string("MeshRenderer");
}

void MeshRendererComponent::OnAttach() {
    auto* graphics = GraphicsSubsystem::Get();
    if (graphics && _item == RenderList::NONE)
        _item = graphics->renderList.Add(gameObject->GetRow(), _mesh.id, _material.id);
}

void MeshRendererComponent::OnDetach() {
    auto* graphics = GraphicsSubsystem::Get();
    if (graphics && _item != RenderList::NONE) graphics->renderList.Remove(_item);
    _item = RenderList::NONE;
}

void MeshRendererComponent::Update() {
    auto* graphics = GraphicsSubsystem::Get();
    if (graphics && _item != RenderList::NONE) graphics->renderList.Change(_item, _mesh.id, _material.id);
}

MeshHandle MeshRendererComponent::GetMesh() const {
    return _mesh;
}

void MeshRendererComponent::SetMesh(MeshHandle mesh) {
    _mesh = mesh;
    Update();
}

Material* MeshRendererComponent::GetMaterial() const {
    auto& assets = AssetManager::Get();
    if (Material* mat = assets.ResolveMaterial(_material)) {
        return mat;
    }
    Mesh* meshPtr = assets.GetMeshPtr(_mesh);
    return meshPtr ? assets.ResolveMaterial(meshPtr->GetMaterial()) : nullptr;
}

void MeshRendererComponent::SetMaterial(MaterialHandle material) {
    _material = material;
    Update();
}

void MeshRendererComponent::DrawImGui() {
    if (auto* mat = GetMaterial()) mat->DrawImGui();
}