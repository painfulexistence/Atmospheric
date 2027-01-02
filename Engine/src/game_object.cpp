#include "game_object.hpp"
#include "application.hpp"
#include "component.hpp"
#include "graphics_subsystem.hpp"
#include "physics_subsystem_3d.hpp"
#include "rigidbody_component.hpp"
#include "sprite_component.hpp"
#include "transform_component.hpp"
#include <algorithm>
#include <atomic>

GameObject::GameObject(Application* app, glm::vec3 position, glm::vec3 rotation, glm::vec3 scale) : _app(app) {
    static std::atomic<uint64_t> births = 0;
    _serial = births++;
    _transform = new TransformComponent(this, position, rotation, scale);
    AddComponent(_transform);
}

GameObject::~GameObject() {
    // Detach in reverse attach order so components can still reach their
    // server-side registries (graphics/physics) while unregistering; the
    // unique_ptrs then destroy them when _components goes away.
    for (auto it = _components.rbegin(); it != _components.rend(); ++it) {
        (*it)->OnDetach();
    }
    for (GameObject* child : _children)
        child->_parent = nullptr;// Transforms::Remove does the same for their rows
    if (_parent) std::erase(_parent->_children, this);
}

void GameObject::SetParent(GameObject* parent) {
    if (parent == _parent) return;
    if (_parent) std::erase(_parent->_children, this);
    _parent = parent;
    if (parent) parent->_children.push_back(this);
    Transforms::Get().SetParent(GetRow(), parent ? parent->GetRow() : Transforms::NONE);
    MoveRigidbody();
}

uint32_t GameObject::GetRow() const {
    return _transform->GetRow();
}

bool GameObject::IsActive() const {
    return Transforms::Get().IsActive(GetRow());
}

void GameObject::SetActive(bool value) {
    Transforms::Get().SetActive(GetRow(), value);
}

const glm::mat4& GameObject::GetShownTransform() const {
    return Transforms::Get().Shown(GetRow());
}

bool GameObject::IsShown() const {
    return Transforms::Get().IsShown(GetRow());
}

void GameObject::MoveRigidbody() {
    if (_rigidbody) _rigidbody->MoveToGameObject();
}

void GameObject::AddComponent(Component* component) {
    _components.push_back(std::unique_ptr<Component>(component));
    // _namedComponents.insert_or_assign(component->GetName(), component);
    component->gameObject = this;
    component->OnAttach();
}

void GameObject::RemoveComponent(Component* component) {
    auto it = std::find_if(_components.begin(), _components.end(), [component](const std::unique_ptr<Component>& c) {
        return c.get() == component;
    });
    if (it != _components.end()) {
        component->OnDetach();
        _components.erase(it);// destroys the component
    }
    // _namedComponents.erase(component->GetName());
}

// Component* GameObject::GetComponent(std::string name) const
// {
//     auto it = _namedComponents.find(name);
//     if (it == _namedComponents.end())
//         return nullptr;
//     else
//         return it->second;
// }

void GameObject::Tick(float dt) {
    if (!IsActive()) return;
    for (const auto& component : _components) {
        if (component->CanTick()) {
            component->OnTick(dt);
        }
    }
}

void GameObject::PhysicsTick(float dt) {
    if (!IsActive()) return;
    for (const auto& component : _components) {
        if (component->CanPhysicsTick()) {
            component->OnPhysicsTick(dt);
        }
    }
}

// Shortcut for adding light component
GameObject* GameObject::AddLight(const LightProps& props) {
    AddComponent<LightComponent>(props);
    return this;
}

// Shortcut for adding camera component
GameObject* GameObject::AddCamera(const CameraProps& props) {
    AddComponent<CameraComponent>(props);
    return this;
}

// Shortcut 1 for adding renderable component
GameObject* GameObject::AddMesh(const std::string& meshName) {
    if (_app) {
        auto graphics = GraphicsSubsystem::Get();
        if (graphics) {
            auto mesh = graphics->GetMesh(meshName);
            AddMesh(mesh);
        }
    }
    return this;
}

// Shortcut 2 for adding renderable component
GameObject* GameObject::AddMesh(MeshHandle mesh) {
    AddComponent<MeshRendererComponent>(mesh);
    return this;
}

GameObject* GameObject::AddSprite(const SpriteProps& props) {
    AddComponent<SpriteComponent>(props);
    return this;
}

// // Shortcut 1 for adding impostor component
// GameObject* GameObject::AddRigidbody(const std::string& meshName, float mass, glm::vec3 linearFactor, glm::vec3
// angularFactor)
// {
//     if (_graphics && _physics) {
//         auto mesh = _graphics->GetMesh(meshName);
//         auto impostor =  new RigidbodyComponent(this, mesh->GetShape(), mass);
//         impostor->SetLinearFactor(linearFactor);
//         impostor->SetAngularFactor(angularFactor);
//         _physics->AddRigidbody(impostor);
//     }
//     return this;
// }

// // Shortcut 2 for adding impostor component
// GameObject* GameObject::AddRigidbody(Mesh* mesh, float mass, glm::vec3 linearFactor, glm::vec3 angularFactor)
// {
//     if (_physics) {
//         auto impostor =  new RigidbodyComponent(this, mesh->GetShape(), mass);
//         impostor->SetLinearFactor(linearFactor);
//         impostor->SetAngularFactor(angularFactor);
//         _physics->AddRigidbody(impostor);
//     }
//     return this;
// }

GameObject* GameObject::AddRigidbody(const RigidbodyProps& props) {
    AddComponent<RigidbodyComponent>(props);
    return this;
}

glm::mat4 GameObject::GetLocalTransform() const {
    return _transform->GetLocalTransform();
}

void GameObject::SetLocalTransform(const glm::mat4& xform) {
    _transform->SetLocalTransform(xform);
    MoveRigidbody();
}

glm::mat4 GameObject::GetObjectTransform() const {
    return _transform->GetWorldTransform();
}

void GameObject::SetObjectTransform(const glm::mat4& xform) {
    _transform->SetWorldTransform(xform);
    MoveRigidbody();
}

void GameObject::SyncObjectTransform(const glm::mat4& xform) {
    _transform->SyncWorldTransform(xform);
}

glm::vec3 GameObject::GetPosition() const {
    return _transform->GetPosition();
}

void GameObject::SetPosition(glm::vec3 value) {
    _transform->SetPosition(value);
    MoveRigidbody();
}

glm::vec3 GameObject::GetRotation() const {
    return _transform->GetRotation();
}

void GameObject::SetRotation(glm::vec3 value) {
    _transform->SetRotation(value);
    MoveRigidbody();
}

glm::vec3 GameObject::GetEulerAngles() const {
    return _transform->GetEulerAngles();
}

void GameObject::SetEulerAngles(glm::vec3 degrees) {
    _transform->SetEulerAngles(degrees);
    MoveRigidbody();
}

glm::vec3 GameObject::GetScale() const {
    return _transform->GetScale();
}

void GameObject::SetScale(glm::vec3 value) {
    _transform->SetScale(value);
}

glm::mat4 GameObject::GetTransform() const {
    return _transform->GetWorldTransform();
}

glm::vec3 GameObject::GetVelocity() const {
    if (_rigidbody == nullptr) throw std::runtime_error("RigidbodyComponent not found");

    return _rigidbody->GetLinearVelocity();
}

void GameObject::SetVelocity(glm::vec3 value) {
    if (_rigidbody == nullptr) throw std::runtime_error("RigidbodyComponent not found");

    _rigidbody->SetLinearVelocity(value);
}

void GameObject::SetPhysicsActivated(bool value) {
    if (_rigidbody == nullptr) return;

    if (value) {
        _rigidbody->WakeUp();
    } else {
        _rigidbody->Sleep();
    }
}

void GameObject::OnCollision(GameObject* other) {
    if (_collisionCallback) {
        _collisionCallback(other);
    }
}
