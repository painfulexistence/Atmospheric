#pragma once
#include "globals.hpp"
#include <concepts>
#include <functional>
#include <map>
#include <memory>
#include <vector>

class Application;
class TransformComponent;

class Component;
class RigidbodyComponent;

struct LightProps;
struct CameraProps;
struct RigidbodyProps;
struct SpriteProps;

class Mesh;

class GraphicsSubsystem;

class Physics3DSubsystem;

class GameObject {
public:
    GameObject(
        Application* app,
        glm::vec3 position = glm::vec3(0.0f),
        glm::vec3 rotation = glm::vec3(0.0f),
        glm::vec3 scale = glm::vec3(1.0f)
    );
    ~GameObject();

    GameObject(const GameObject&) = delete;
    GameObject& operator=(const GameObject&) = delete;

    GameObject* GetParent() const {
        return _parent;
    }
    // It keeps its place in the parent, and so moves in the world. Null for none.
    void SetParent(GameObject* parent);
    const std::vector<GameObject*>& GetChildren() const {
        return _children;
    }

    bool IsActive() const;
    void SetActive(bool value);

    template<std::derived_from<Component> T> [[nodiscard]] T* GetComponent() const {
        for (const auto& component : _components) {
            if (T* cast = dynamic_cast<T*>(component.get())) {
                return cast;
            }
        }
        return nullptr;
    }
    // Component* GetComponent(std::string name) const;
    template<std::derived_from<Component> T, typename... Args> Component* AddComponent(Args&&... args) {
        auto owned = std::make_unique<T>(this, std::forward<Args>(args)...);
        T* component = owned.get();
        _components.push_back(std::move(owned));
        component->gameObject = this;
        component->OnAttach();
        return component;
    }
    // Takes ownership of a heap-allocated component (callers pass `new T(...)`).
    void AddComponent(Component* component);
    // Detaches and destroys the component; the pointer is invalid afterwards.
    void RemoveComponent(Component* component);

    // Read-only access to all attached components (used by the editor to drive
    // each component's DrawImGui generically).
    const std::vector<std::unique_ptr<Component>>& GetComponents() const {
        return _components;
    }

    void Tick(float dt);
    void PhysicsTick(float dt);

    Application* GetApp() const {
        return _app;
    }

    GameObject* AddLight(const LightProps&);
    GameObject* AddCamera(const CameraProps&);
    GameObject* AddMesh(const std::string& meshName);
    GameObject* AddMesh(MeshHandle mesh);
    GameObject* AddSprite(const SpriteProps& props);
    GameObject* AddRigidbody(const RigidbodyProps& props);
    // GameObject* AddRigidbody(const std::string& meshName, float mass = 0.0f, glm::vec3 linearFactor =
    // glm::vec3(1.0f), glm::vec3 angularFactor = glm::vec3(1.0f)); GameObject* AddRigidbody(Mesh* mesh, float mass =
    // 0.0f, glm::vec3 linearFactor = glm::vec3(1.0f), glm::vec3 angularFactor = glm::vec3(1.0f));

    glm::mat4 GetLocalTransform() const;
    void SetLocalTransform(const glm::mat4& xform);

    glm::mat4 GetObjectTransform() const;
    void SetObjectTransform(const glm::mat4& xform);

    void SyncObjectTransform(const glm::mat4& xform);

    glm::vec3 GetPosition() const;
    glm::vec3 GetRotation() const;// radians
    glm::vec3 GetScale() const;
    void SetPosition(glm::vec3 value);
    void SetRotation(glm::vec3 value);// radians
    void SetScale(glm::vec3 value);

    // User-friendly rotation API (degrees)
    glm::vec3 GetEulerAngles() const;
    void SetEulerAngles(glm::vec3 degrees);

    glm::mat4 GetTransform() const;// World space

    // The world transform as the frame that is being drawn has it. For drawing: the game
    // may be changing the other one at the same time.
    const glm::mat4& GetShownTransform() const;
    bool IsShown() const;
    // Counts up: an older object has a smaller one.
    uint64_t GetSerial() const {
        return _serial;
    }
    // Its row in Transforms.
    uint32_t GetRow() const;

    glm::vec3 GetVelocity() const;
    void SetVelocity(glm::vec3 value);

    void SetPhysicsActivated(bool value);

    const std::string& GetName() const {
        return _name;
    }
    void SetName(const std::string& name) {
        _name = name;
    }

    void SetCollisionCallback(std::function<void(GameObject*)> callback) {
        _collisionCallback = callback;
    }

    void OnCollision(GameObject* other);

private:
    std::string _name = " ";
    // Sole owner of attached components; ~GameObject detaches each one first
    // so components unregister from server-side registries before dying.
    std::vector<std::unique_ptr<Component>> _components;
    // std::map<std::string, Component*> _namedComponents;
    Application* _app = nullptr;
    TransformComponent* _transform = nullptr;
    uint64_t _serial;
    GameObject* _parent = nullptr;
    std::vector<GameObject*> _children;
    RigidbodyComponent* _rigidbody = nullptr;// it says so itself, in OnAttach
    std::function<void(GameObject*)> _collisionCallback;

    // Puts the rigidbody, if there is one, where the object is.
    void MoveRigidbody();

    friend class RigidbodyComponent;
};
