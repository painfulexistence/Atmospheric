#pragma once
#include "component.hpp"
#include "frustum.hpp"// AABB
#include "globals.hpp"
#include "render_list.hpp"
#include <glm/mat4x4.hpp>
#include <memory>
#include <vector>

class GameObject;

// Declares one prototype mesh drawn N times from a single component, so a field
// of trees/rocks/grass costs one frustum test, one draw, and an upload only when
// it changes, instead of N GameObjects.
//
// v1 scope: one prototype per instancer; per-instance data is the model matrix
// only (no per-instance color/tint yet); culling is whole-cloud (the cloud's
// AABB is frustum-tested as a unit — no per-instance culling / GPU culling).
struct MeshInstancerProps {
    MeshHandle prototype;// the mesh drawn once per instance
    MaterialHandle material;// optional shared override; INVALID → prototype's own material
    std::vector<glm::mat4> localTransforms;// per-instance TRS, relative to the GameObject
};

class MeshInstancerComponent : public Component {
public:
    MeshInstancerComponent(GameObject* gameObject, MeshInstancerProps props);
    ~MeshInstancerComponent() override;

    std::string GetName() const override {
        return "MeshInstancer";
    }

    void OnAttach() override;// registers with GraphicsSubsystem
    void OnDetach() override;// unregisters

    MeshHandle GetMesh() const {
        return _props.prototype;
    }
    // INVALID: the prototype mesh's own.
    MaterialHandle GetMaterialHandle() const {
        return _props.material;
    }

    size_t InstanceCount() const {
        return _props.localTransforms.size();
    }

    // Replace / edit the instance set. Both mark the cloud dirty so the next
    // GetCloud() recomputes world matrices and the AABB.
    void SetTransforms(std::vector<glm::mat4> localTransforms);
    void UpdateTransform(size_t index, const glm::mat4& localTransform);

    // For GraphicsSubsystem::Publish(). Places in the world are worked out again
    // only when the instances changed or the GameObject moved.
    RenderList::Cloud GetCloud();

private:
    // Rebuilds _places (goTransform * local) and the cloud AABB. The
    // AABB sweeps the prototype's local bounding box across every instance, so a
    // frustum test on the 8 corners conservatively covers the whole cloud.
    void _rebuild();
    bool _needsRebuild() const;

    MeshInstancerProps _props;
    std::shared_ptr<RenderList::Places> _places = std::make_shared<RenderList::Places>();
    AABB _cloudBounds{};
    // Cached GameObject world transform the cache was built against; a mismatch
    // (or _dirty) triggers a rebuild. The all-zero sentinel forces the first.
    glm::mat4 _cachedGoTransform{ 0.0f };
    bool _dirty = true;
};
