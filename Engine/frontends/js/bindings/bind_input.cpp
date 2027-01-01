#include "Atmospheric/input_subsystem.hpp"
#include "bindings.hpp"

static InputSubsystem* GetInput() {
    return InputSubsystem::Get();
}

EMSCRIPTEN_BINDINGS(atmospheric_input) {
    emscripten::function("getInput", &GetInput, emscripten::allow_raw_pointers());

    emscripten::class_<InputSubsystem>("InputSubsystem")
        .function("isKeyDown", &InputSubsystem::IsKeyDown)
        .function("isKeyUp", &InputSubsystem::IsKeyUp)
        .function("isKeyPressed", &InputSubsystem::IsKeyPressed)
        .function("isKeyReleased", &InputSubsystem::IsKeyReleased)
        .function("isMouseButtonDown", &InputSubsystem::IsMouseButtonDown)
        .function("isMouseButtonPressed", &InputSubsystem::IsMouseButtonPressed)
        .function("getMousePosition", &InputSubsystem::GetMousePosition);

    emscripten::enum_<Key>("Key")
        .value("SPACE", Key::SPACE)
        .value("ENTER", Key::ENTER)
        .value("ESCAPE", Key::ESCAPE)
        .value("UP", Key::UP)
        .value("DOWN", Key::DOWN)
        .value("LEFT", Key::LEFT)
        .value("RIGHT", Key::RIGHT)
        .value("NUM_0", Key::Num0)
        .value("NUM_1", Key::Num1)
        .value("NUM_2", Key::Num2)
        .value("NUM_3", Key::Num3)
        .value("NUM_4", Key::Num4)
        .value("NUM_5", Key::Num5)
        .value("NUM_6", Key::Num6)
        .value("NUM_7", Key::Num7)
        .value("NUM_8", Key::Num8)
        .value("NUM_9", Key::Num9)
        .value("A", Key::A)
        .value("B", Key::B)
        .value("C", Key::C)
        .value("D", Key::D)
        .value("E", Key::E)
        .value("F", Key::F)
        .value("G", Key::G)
        .value("H", Key::H)
        .value("I", Key::I)
        .value("J", Key::J)
        .value("K", Key::K)
        .value("L", Key::L)
        .value("M", Key::M)
        .value("N", Key::N)
        .value("O", Key::O)
        .value("P", Key::P)
        .value("Q", Key::Q)
        .value("R", Key::R)
        .value("S", Key::S)
        .value("T", Key::T)
        .value("U", Key::U)
        .value("V", Key::V)
        .value("W", Key::W)
        .value("X", Key::X)
        .value("Y", Key::Y)
        .value("Z", Key::Z);
}
