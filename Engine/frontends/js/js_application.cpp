#include "js_application.hpp"
#include <GLFW/glfw3.h>

void JsApplication::OnInit() {
    AssetManager::Get().LoadDefaultTextures();

    MaterialProps defaultProps;
    defaultProps.diffuse = glm::vec3(1.0f);
    AssetManager::Get().CreateMaterial("Default", defaultProps);

    // The stage is one drawable on the UI layers, drawn after the 3D world and
    // its post-processing: exact colours, origin top left, y down.
    auto* stageObject = CreateGameObject();
    stageObject->SetName("__stage__");
    _stage = static_cast<StageDrawable*>(stageObject->AddComponent<StageDrawable>());

    StartEmptyScene();
}

void JsApplication::Resize(int width, int height) {
    auto* window = static_cast<GLFWwindow*>(Window::Get()->GetNativeHandle());
    glfwSetWindowSize(window, width, height);
    auto* camera = GraphicsSubsystem::Get()->GetMainCamera();
    if (camera && !camera->IsOrthographic() && height > 0) {
        camera->SetAspectRatio(static_cast<float>(width) / static_cast<float>(height));
    }
}
