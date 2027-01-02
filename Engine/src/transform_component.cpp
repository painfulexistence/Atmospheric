#include "transform_component.hpp"
#include "game_object.hpp"
#include "imgui.h"

TransformComponent::TransformComponent(GameObject* owner, glm::vec3 position, glm::vec3 rotation, glm::vec3 scale)
  : _row(Transforms::Get().Add(position, rotation, scale)) {
    gameObject = owner;
}

TransformComponent::~TransformComponent() {
    Transforms::Get().Remove(_row);
}

void TransformComponent::DrawImGui() {
    glm::vec3 pos = GetPosition();
    glm::vec3 rot = GetRotation();
    glm::vec3 scale = GetScale();
    if (ImGui::DragFloat3("Position", &pos.x, 0.1f)) SetPosition(pos);
    if (ImGui::DragFloat3("Rotation", &rot.x, 1.0f)) SetRotation(rot);
    if (ImGui::DragFloat3("Scale", &scale.x, 0.1f)) SetScale(scale);
}

void TransformComponent::SetPosition(const glm::vec3& position) {
    Transforms::Get().SetPosition(_row, position);
}

void TransformComponent::SetRotation(const glm::vec3& rotation) {
    Transforms::Get().SetRotation(_row, rotation);
}

void TransformComponent::SetScale(const glm::vec3& scale) {
    Transforms::Get().SetScale(_row, scale);
}

glm::mat4 TransformComponent::GetLocalTransform() const {
    return Transforms::Get().Local(_row);
}

glm::mat4 TransformComponent::GetWorldTransform() const {
    return Transforms::Get().World(_row);
}

void TransformComponent::SetLocalTransform(const glm::mat4& transform) {
    Transforms::Get().SetLocal(_row, transform);
}

void TransformComponent::SetWorldTransform(const glm::mat4& transform) {
    Transforms::Get().SetWorld(_row, transform);
}

void TransformComponent::SyncWorldTransform(const glm::mat4& transform) {
    // A rigidbody's transform has no scale; keep the object's own.
    auto& transforms = Transforms::Get();
    glm::vec3 scale = transforms.GetScale(_row);
    if (transforms.GetParent(_row) != Transforms::NONE) {
        const glm::mat4& world = transforms.World(_row);
        for (int axis = 0; axis < 3; ++axis)
            scale[axis] = glm::length(glm::vec3(world[axis]));
    }
    glm::mat4 scaled = transform;
    for (int axis = 0; axis < 3; ++axis)
        scaled[axis] *= scale[axis];
    SetWorldTransform(scaled);
}

// User-friendly API using degrees
void TransformComponent::SetEulerAngles(const glm::vec3& degrees) {
    SetRotation(glm::radians(degrees));
}

glm::vec3 TransformComponent::GetEulerAngles() const {
    return glm::degrees(GetRotation());
}
