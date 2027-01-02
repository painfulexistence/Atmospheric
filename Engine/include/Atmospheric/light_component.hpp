#pragma once
#include "component.hpp"
#include "globals.hpp"
#include <glm/mat4x4.hpp>
#include <glm/vec3.hpp>

enum class LightType { Directional = 0, Point = 1, Spot = 2, Area = 3 };

struct LightProps {
    // Color reference: http://planetpixelemporium.com/tutorialpages/light.html
    // Attenuation reference: http://wiki.ogre3d.org/tiki-index.php?page=-Point+Light+Attenuation
    LightType type;
    glm::vec3 ambient;
    glm::vec3 diffuse;
    glm::vec3 specular;
    glm::vec3 direction;
    glm::vec3 attenuation;
    float intensity = 1.0f;
    bool castShadow = false;
    float shadowDistance = 200.0f;// see LightComponent
};

// What the renderer needs to know of a light. It gets a copy for each frame.
struct LightView {
    LightType type;
    glm::vec3 direction;
    glm::vec3 attenuation;
    glm::vec3 ambient;
    glm::vec3 diffuse;
    glm::vec3 specular;
    float intensity = 1.0f;
    bool castShadow = false;
    // Directional lights: how far from the light's own position things cast and
    // receive shadows, to every side. The shadow map is stretched over it, so a
    // small scene gets much sharper shadows from a small value.
    float shadowDistance = 200.0f;

    glm::vec3 GetPosition() const {
        return _position;
    }
    glm::mat4 GetProjectionMatrix(int cascadedIndex = 0) const;
    glm::mat4 GetViewMatrix(GLenum facing = GL_TEXTURE_CUBE_MAP_POSITIVE_X) const;
    glm::mat4 GetProjectionViewMatrix(int cascadedIndex = 0, GLenum facing = GL_TEXTURE_CUBE_MAP_POSITIVE_X) const;

protected:
    glm::vec3 _position = glm::vec3(0.0f);
};

class LightComponent
  : public Component
  , public LightView {
public:
    LightComponent(GameObject* gameObject, LightProps props);

    std::string GetName() const override;

    void OnAttach() override;
    void OnDetach() override;
    void DrawImGui() override;

    // As it is now, in the world.
    LightView GetView() const;

    glm::vec3 GetPosition() const;
    glm::mat4 GetViewMatrix(GLenum facing = GL_TEXTURE_CUBE_MAP_POSITIVE_X) const {
        return GetView().GetViewMatrix(facing);
    }
    glm::mat4 GetProjectionViewMatrix(int cascadedIndex = 0, GLenum facing = GL_TEXTURE_CUBE_MAP_POSITIVE_X) const {
        return GetView().GetProjectionViewMatrix(cascadedIndex, facing);
    }
};
