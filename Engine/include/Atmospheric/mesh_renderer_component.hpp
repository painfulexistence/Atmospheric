#pragma once
#include "component.hpp"
#include "globals.hpp"

class GameObject;

class Mesh;

class Material;

class MeshRendererComponent : public Component {
public:
    MeshRendererComponent(GameObject* gameObject, MeshHandle mesh);

    ~MeshRendererComponent();

    std::string GetName() const override;

    void OnAttach() override;
    void OnDetach() override;
    void DrawImGui() override;

    MeshHandle GetMesh() const;

    void SetMesh(MeshHandle mesh);

    // Resolves the override handle, falling back to the mesh's own material.
    Material* GetMaterial() const;

    // This one's own; INVALID means the mesh's. GetMaterial() is the one it is
    // really drawn with.
    MaterialHandle GetMaterialHandle() const {
        return _material;
    }

    void SetMaterial(MaterialHandle material);

private:
    void Update();

    MeshHandle _mesh;
    MaterialHandle _material;
    uint32_t _item = 0xffffffff;// RenderList::NONE
};