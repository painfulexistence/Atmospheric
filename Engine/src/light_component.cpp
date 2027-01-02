#include "light_component.hpp"
#include "application.hpp"
#include "game_object.hpp"
#include "graphics_subsystem.hpp"
#include "imgui.h"

static glm::vec3 Direction(GLenum face) {
    switch (face) {
    case GL_TEXTURE_CUBE_MAP_POSITIVE_X:
        return glm::vec3(1.f, 0.f, 0.f);
    case GL_TEXTURE_CUBE_MAP_NEGATIVE_X:
        return glm::vec3(-1.f, 0.f, 0.f);
    case GL_TEXTURE_CUBE_MAP_POSITIVE_Y:
        return glm::vec3(0.f, 1.f, 0.f);
    case GL_TEXTURE_CUBE_MAP_NEGATIVE_Y:
        return glm::vec3(0.f, -1.f, 0.f);
    case GL_TEXTURE_CUBE_MAP_POSITIVE_Z:
        return glm::vec3(0.f, 0.f, 1.f);
    case GL_TEXTURE_CUBE_MAP_NEGATIVE_Z:
        return glm::vec3(0.f, 0.f, -1.f);
    default:
        std::runtime_error("Invalid cube face");
        return glm::vec3(1.f, 0.f, 0.f);
    }
}

static glm::vec3 WorldUp(GLenum face) {
    switch (face) {
    case GL_TEXTURE_CUBE_MAP_POSITIVE_X:
        return glm::vec3(0.f, -1.f, 0.f);
    case GL_TEXTURE_CUBE_MAP_NEGATIVE_X:
        return glm::vec3(0.f, -1.f, 0.f);
    case GL_TEXTURE_CUBE_MAP_POSITIVE_Y:
        return glm::vec3(0.f, 0.f, 1.f);
    case GL_TEXTURE_CUBE_MAP_NEGATIVE_Y:
        return glm::vec3(0.f, 0.f, -1.f);
    case GL_TEXTURE_CUBE_MAP_POSITIVE_Z:
        return glm::vec3(0.f, -1.f, 0.f);
    case GL_TEXTURE_CUBE_MAP_NEGATIVE_Z:
        return glm::vec3(0.f, -1.f, 0.f);
    default:
        std::runtime_error("Invalid cube face");
        return glm::vec3(0.f, -1.f, 0.f);
    }
}

LightComponent::LightComponent(GameObject* gameObject, LightProps props) {
    type = props.type;
    direction = props.direction;
    ambient = props.ambient;
    diffuse = props.diffuse;
    specular = props.specular;
    intensity = props.intensity;
    attenuation = props.attenuation;
    castShadow = props.castShadow;
    shadowDistance = props.shadowDistance;
}

std::string LightComponent::GetName() const {
    return std::string("Light");
}

void LightComponent::DrawImGui() {
    if (type == LightType::Directional)
        ImGui::DragFloat3("direction", &direction.x);
    else if (type == LightType::Point)
        ImGui::DragFloat3("attenuation", &attenuation.x);
    ImGui::ColorEdit3("diffuse", &diffuse.r);
    ImGui::ColorEdit3("specular", &specular.r);
    ImGui::ColorEdit3("ambient", &ambient.r);
    ImGui::DragFloat("intensity", &intensity);
    ImGui::Checkbox("castShadow", &castShadow);
}

void LightComponent::OnAttach() {
    if (gameObject && gameObject->GetApp() && GraphicsSubsystem::Get()) {
        GraphicsSubsystem::Get()->RegisterLight(this);
    }
}

void LightComponent::OnDetach() {
    if (gameObject && gameObject->GetApp() && GraphicsSubsystem::Get()) {
        GraphicsSubsystem::Get()->UnregisterLight(this);
    }
}

glm::vec3 LightComponent::GetPosition() const {
    return glm::vec3(gameObject->GetTransform()[3]);
}

LightView LightComponent::GetView() const {
    LightComponent now = *this;
    now._position = GetPosition();
    return now;
}

glm::mat4 LightView::GetProjectionMatrix(int cascadedIndex) const {
    if (type == LightType::Directional) {
        // The view looks at the light's position from shadowDistance away, so the
        // position is in the middle of the depth range, as it is of the sides.
        const float size = shadowDistance;
        return glm::ortho(-size, size, -size, size, 0.0f, 2.0f * size);
    } else {
        // NOTES:
        //  Here a small farZ would be used to avoid unnecessary shadow calculation of cutoff point lights
        float nearZ = 0.1f, farZ = 400.0f;
        return glm::perspective(glm::radians(90.0f), 1.0f, nearZ, farZ);
    }
}

glm::mat4 LightView::GetViewMatrix(GLenum facing) const {
    auto pos = GetPosition();
    if (type == LightType::Directional) {
        // NOTES:
        //  To simulate real world lighting, directional light should be placed as far as possible,
        //  but here it is placed where everything within shadowDistance of its position fits into clip space.
        const glm::vec3 forward = glm::normalize(direction);
        // A light from straight above needs another up vector.
        const glm::vec3 up = std::abs(forward.y) > 0.999f ? glm::vec3(0.f, 0.f, 1.f) : glm::vec3(0.f, 1.f, 0.f);
        return glm::lookAt(pos - forward * shadowDistance, pos, up);
    } else {
        return glm::lookAt(pos, pos + Direction(facing), WorldUp(facing));
    }
}

glm::mat4 LightView::GetProjectionViewMatrix(int cascadedIndex, GLenum facing) const {
    return GetProjectionMatrix(cascadedIndex) * GetViewMatrix(facing);
}
