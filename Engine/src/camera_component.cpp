#include "camera_component.hpp"
#include "application.hpp"
#include "game_object.hpp"
#include "graphics_subsystem.hpp"

static const float gmaxVAngle = PI / 2.0f - 0.01f;
static const float gminVAngle = -PI / 2.0f + 0.01f;

CameraComponent::CameraComponent(GameObject* gameObject, const CameraProps& props) {
    this->gameObject = gameObject;
    if (props.isOrthographic) {
        _isOrthographic = true;
        _orthoWidth = props.orthographic.width;
        _orthoHeight = props.orthographic.height;
        _nearZ = props.orthographic.nearClip;
        _farZ = props.orthographic.farClip;
        _projectionMatrix = glm::ortho(
            -props.orthographic.width * .5f,
            props.orthographic.width * .5f,
            -props.orthographic.height * .5f,
            props.orthographic.height * .5f,
            props.orthographic.nearClip,
            props.orthographic.farClip
        );
    } else {
        _isOrthographic = false;
        _fov = props.perspective.fieldOfView;
        _aspectRatio = props.perspective.aspectRatio;
        _nearZ = props.perspective.nearClip;
        _farZ = props.perspective.farClip;
        _projectionMatrix = glm::perspective(
            glm::radians(props.perspective.fieldOfView),
            props.perspective.aspectRatio,
            props.perspective.nearClip,
            props.perspective.farClip
        );
    }
    _eyeOffset = props.eyeOffset;
    _vhAngle = glm::vec2(props.verticalAngle, props.horizontalAngle);
}

std::string CameraComponent::GetName() const {
    return std::string("Camera");
}

void CameraComponent::DrawImGui() {
}

void CameraComponent::OnAttach() {
    if (gameObject && gameObject->GetApp() && GraphicsSubsystem::Get()) {
        GraphicsSubsystem::Get()->RegisterCamera(this);
    }
}

void CameraComponent::OnDetach() {
    if (gameObject && gameObject->GetApp() && GraphicsSubsystem::Get()) {
        GraphicsSubsystem::Get()->UnregisterCamera(this);
    }
}

void CameraComponent::SetPerspective(float fov, float aspectRatio, float nearClip, float farClip) {
    _isOrthographic = false;
    _fov = fov;
    _aspectRatio = aspectRatio;
    _nearZ = nearClip;
    _farZ = farClip;
    _projectionMatrix = glm::perspective(glm::radians(fov), aspectRatio, nearClip, farClip);
}

void CameraComponent::SetAspectRatio(float aspectRatio) {
    SetPerspective(_fov, aspectRatio, _nearZ, _farZ);
}

void CameraComponent::SetOrthographic(float width, float height, float nearClip, float farClip) {
    _isOrthographic = true;
    _orthoWidth = width;
    _orthoHeight = height;
    _nearZ = nearClip;
    _farZ = farClip;
    _projectionMatrix = glm::ortho(-width * .5f, width * .5f, -height * .5f, height * .5f, nearClip, farClip);
}

glm::vec3 CameraComponent::GetEyePosition() {
    glm::mat4 xform = gameObject->GetObjectTransform();
    return glm::vec3(xform * glm::vec4(_eyeOffset, 1.0));
}

glm::vec3 CameraComponent::GetEyeDirection() {
    float vAngle = _vhAngle.x, hAngle = _vhAngle.y;
    return glm::vec3(glm::cos(vAngle) * glm::cos(hAngle), glm::sin(vAngle), glm::sin(hAngle) * glm::cos(vAngle));
}

glm::mat4 CameraComponent::GetViewMatrix() {
    glm::vec3 eyePos = GetEyePosition();
    return glm::lookAt(eyePos, eyePos + GetEyeDirection(), glm::vec3(0, 1, 0));
}

glm::mat4 CameraComponent::GetProjectionMatrix() {
    return _projectionMatrix;
}

CameraView CameraComponent::GetView() {
    return { GetEyePosition(), GetEyeDirection(), GetViewMatrix(), _projectionMatrix, _isOrthographic };
}

// Exact bit compare — GetViewMatrix() returns identical bits when the
// GameObject transform and yaw/pitch haven't changed, so a mismatch on any
// element means the camera actually moved.
static bool MatBitsEqual(const glm::mat4& a, const glm::mat4& b) {
    for (int c = 0; c < 4; ++c)
        for (int r = 0; r < 4; ++r)
            if (a[c][r] != b[c][r]) return false;
    return true;
}

const Frustum& CameraComponent::GetViewFrustum() {
    const glm::mat4 vp = GetProjectionMatrix() * GetViewMatrix();
    if (!_cachedFrustum || !MatBitsEqual(vp, _cachedFrustumVP)) {
        _cachedFrustum.emplace(vp);
        _cachedFrustumVP = vp;
    }
    return *_cachedFrustum;
}

glm::vec3 CameraComponent::GetMoveVector(Axis axis) {
    glm::vec3 dir = GetEyeDirection();
    switch (axis) {
    case Axis::BACK:
    case Axis::FRONT:
        return glm::normalize(glm::vec3(dir.x, 0, dir.z));
    case Axis::RIGHT:
    case Axis::LEFT:
        return glm::normalize(glm::cross(dir, glm::vec3(0, 1, 0)));
    case Axis::UP:
    case Axis::DOWN:
        return glm::vec3(0, 1, 0);
    default:
        throw std::runtime_error("Invalid camera move axis");
    }
}

void CameraComponent::Yaw(float angleOffset) {
    _vhAngle.y += angleOffset;
}

void CameraComponent::Pitch(float angleOffset) {
    _vhAngle.x = std::max(gminVAngle, std::min(gmaxVAngle, _vhAngle.x + angleOffset));
}

void CameraComponent::SetEyeDirection(const glm::vec3& dir) {
    glm::vec3 d = glm::normalize(dir);
    // Inverse of GetEyeDirection(): dir = (cos v cos h, sin v, sin h cos v).
    _vhAngle.x = std::max(gminVAngle, std::min(gmaxVAngle, std::asin(std::max(-1.0f, std::min(1.0f, d.y)))));
    _vhAngle.y = std::atan2(d.z, d.x);
}

void CameraComponent::SetSize(float size) {
    if (_isOrthographic) {
        float aspectRatio = _orthoWidth / _orthoHeight;// Maintain aspect ratio
        _orthoHeight = size;
        _orthoWidth = size * aspectRatio;
        _projectionMatrix =
            glm::ortho(-_orthoWidth * .5f, _orthoWidth * .5f, -_orthoHeight * .5f, _orthoHeight * .5f, _nearZ, _farZ);
    }
}
