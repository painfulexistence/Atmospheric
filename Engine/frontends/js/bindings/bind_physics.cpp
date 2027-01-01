#include "Atmospheric/physics_subsystem_3d.hpp"
#include "Atmospheric/rigidbody_component.hpp"
#include "bindings.hpp"

using emscripten::val;

// { point, normal, distance, address } of the nearest hit, or null. The address
// is that of the GameObject (see GameObject.getAddress).
static val Raycast(const glm::vec3& from, const glm::vec3& to) {
    RaycastHit hit;
    if (!Physics3DSubsystem::Get()->Raycast(from, to, hit)) return val::null();
    val result = val::object();
    result.set("point", hit.point);
    result.set("normal", hit.normal);
    result.set("distance", hit.hitDistance);
    result.set("address", reinterpret_cast<uintptr_t>(hit.gameObject));
    return result;
}

static void SetGravity(const glm::vec3& acceleration) {
    Physics3DSubsystem::Get()->SetGravity(acceleration);
}

EMSCRIPTEN_BINDINGS(atmospheric_physics) {
    emscripten::function("raycast", &Raycast);
    emscripten::function("setGravity", &SetGravity);

    emscripten::class_<RigidbodyComponent>("RigidbodyComponent")
        .property("mass", &RigidbodyComponent::GetMass, &RigidbodyComponent::SetMass)
        .property("linearVelocity", &RigidbodyComponent::GetLinearVelocity, &RigidbodyComponent::SetLinearVelocity)
        .property("angularVelocity", &RigidbodyComponent::GetAngularVelocity, &RigidbodyComponent::SetAngularVelocity)
        .property("linearFactor", &RigidbodyComponent::GetLinearFactor, &RigidbodyComponent::SetLinearFactor)
        .property("angularFactor", &RigidbodyComponent::GetAngularFactor, &RigidbodyComponent::SetAngularFactor)
        .function("addForce", &RigidbodyComponent::AddForce)
        .function("addForceAtPosition", &RigidbodyComponent::AddForceAtPosition)
        .function("addImpulse", &RigidbodyComponent::AddImpulse)
        .function("addImpulseAtPosition", &RigidbodyComponent::AddImpulseAtPosition)
        .function("addTorque", &RigidbodyComponent::AddTorque)
        .function("addTorqueImpulse", &RigidbodyComponent::AddTorqueImpulse)
        .function("setGravity", &RigidbodyComponent::SetGravity)
        .function("wakeUp", &RigidbodyComponent::WakeUp)
        .function("sleep", &RigidbodyComponent::Sleep);
}
