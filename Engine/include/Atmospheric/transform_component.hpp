#pragma once
#include "component.hpp"
#include "globals.hpp"
#include "transforms.hpp"

// The place of its GameObject, which is a row of Transforms.
class TransformComponent : public Component {
public:
    TransformComponent(GameObject* owner, glm::vec3 position, glm::vec3 rotation, glm::vec3 scale);
    ~TransformComponent();

    TransformComponent(const TransformComponent&) = delete;
    TransformComponent& operator=(const TransformComponent&) = delete;

    uint32_t GetRow() const {
        return _row;
    }

    std::string GetName() const override {
        return "Transform";
    }

    void DrawImGui() override;

    // Position
    glm::vec3 GetPosition() const {
        return Transforms::Get().GetPosition(_row);
    }
    void SetPosition(const glm::vec3& position);

    // Rotation (radians)
    glm::vec3 GetRotation() const {
        return Transforms::Get().GetRotation(_row);
    }
    void SetRotation(const glm::vec3& rotation);

    // Rotation (degrees) - user-friendly API
    glm::vec3 GetEulerAngles() const;
    void SetEulerAngles(const glm::vec3& degrees);

    // Scale
    glm::vec3 GetScale() const {
        return Transforms::Get().GetScale(_row);
    }
    void SetScale(const glm::vec3& scale);

    // Transform matrices
    glm::mat4 GetLocalTransform() const;
    glm::mat4 GetWorldTransform() const;

    void SetLocalTransform(const glm::mat4& transform);
    void SetWorldTransform(const glm::mat4& transform);
    void SyncWorldTransform(const glm::mat4& transform);

private:
    uint32_t _row;
};
