#pragma once
#include "bullet_collision.hpp"
#include "bullet_dynamics.hpp"
#include "bullet_linear_math.hpp"
#include "component.hpp"
#include "globals.hpp"
#include <memory>

struct RigidbodyProps {
    float mass = 1.0f;
    float friction = 1.0f;
    float restitution = 0.0f;
    float linearDamping = 0.0f;
    float angularDamping = 0.0f;
    glm::vec3 linearFactor = glm::vec3(1.0f, 1.0f, 1.0f);
    glm::vec3 angularFactor = glm::vec3(1.0f, 1.0f, 1.0f);
    btCollisionShape* shape = nullptr;
    bool useGravity = true;
    bool isKinematic = false;
};

class GameObject;
class Physics3DSubsystem;

class RigidbodyComponent : public Component {
public:
    RigidbodyComponent(
        GameObject* gameObject,
        btCollisionShape* shape,
        float mass = 0.0f,
        glm::vec3 linearFactor = glm::vec3(1.0f),
        glm::vec3 angularFactor = glm::vec3(1.0f)
    );
    RigidbodyComponent(GameObject* gameObject, const RigidbodyProps& props);
    ~RigidbodyComponent();

    std::string GetName() const override;

    void OnAttach() override;
    void OnDetach() override;
    void DrawImGui() override;

    float GetMass() const;
    void SetMass(float mass);

    glm::mat4 GetWorldTransform();
    void SetWorldTransform(const glm::vec3& position, const glm::vec3& rotation);
    // Puts the body where its object is, without moving it there through the world.
    void MoveToGameObject();

    void WakeUp();
    void Sleep();

    void AddForce(const glm::vec3& force);
    void AddForceAtPosition(const glm::vec3& force, const glm::vec3& position);
    void AddImpulse(const glm::vec3& impulse);
    void AddImpulseAtPosition(const glm::vec3& impulse, const glm::vec3& position);
    void AddTorque(const glm::vec3& torque);
    void AddTorqueImpulse(const glm::vec3& torque);

    // This will override the dynamics world gravity
    void SetGravity(const glm::vec3& acc);

    glm::vec3 GetLinearFactor() const;
    void SetLinearFactor(const glm::vec3& fac);
    glm::vec3 GetAngularFactor() const;
    void SetAngularFactor(const glm::vec3& fac);

    glm::vec3 GetLinearVelocity() const;
    void SetLinearVelocity(const glm::vec3& vel);
    glm::vec3 GetAngularVelocity() const;
    void SetAngularVelocity(const glm::vec3& vel);

    bool IsKinematic() const;

private:
    // Notes that Bullet has moved the body; for the ones at rest there is nothing to do.
    struct MotionState : btDefaultMotionState {
        using btDefaultMotionState::btDefaultMotionState;
        bool hasMoved = false;
        void setWorldTransform(const btTransform& transform) override {
            btDefaultMotionState::setWorldTransform(transform);
            hasMoved = true;
        }
    };
    // The component owns its Bullet objects; btRigidBody does not delete its
    // motion state, so we hold that separately. OnDetach removes the body
    // from the world before either is destroyed.
    std::unique_ptr<MotionState> _motionState;
    std::unique_ptr<btRigidBody> _rigidbody;
    friend class Physics3DSubsystem;
};