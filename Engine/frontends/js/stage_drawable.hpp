#pragma once
#include "Atmospheric/batch_renderer_2d.hpp"
#include "Atmospheric/canvas_drawable.hpp"
#include "Atmospheric/canvas_shader.hpp"
#include "Atmospheric/scene_2d.hpp"
#include <glm/vec2.hpp>
#include <memory>
#include <vector>

// Draws the 2D scene of the JavaScript frontend.
//
// The containers live in the engine's memory (Scene2D), which JavaScript writes to
// directly, and whole branches of them are drawn by one operation. What needs more
// than that (filters, masks, shaders of the game's own) is taken apart by JavaScript.
// So a frame is a short list of 32-bit words, back to front: a run of operations,
// each an opcode followed by its words (f = float32, u = uint32; colours are
// 0xAABBGGRR, not multiplied by their alpha):
//
//   Branch    u root, u run, u colour, f x and y scale and offset to clip space,
//             f a b c d tx ty
//             A run of a tree that Scene2D has prepared.
//   Quad      u texture, u blend, u colour, f x0 y0 … x3 y3, f u0 v0 … u3 v3
//   Geometry  u geometry, u firstIndex, u indexCount, u texture, u blend,
//             u colour, f a b c d tx ty
//   MaskPush  u inverse, u pieces, then per piece: u points, f x0 y0 x1 y1 …
//   MaskPop
//   TargetPush u texture, u width, u height, u clear, f r g b a, f x y w h
//             Draws into the first width × height pixels of a canvas texture, which
//             show the rectangle x y w h. The masks outside do not count in it. The colour
//             to clear with is multiplied by its alpha.
//   TargetPop
//   Copy      u texture, i x, i y, i width, i height
//             Takes that part of what is being drawn on, in pixels from its top left,
//             as it is so far (CanvasCopy).
//   Shader    u shader, u blend, u flags, i depthBias, u topology, u indexBuffer,
//             u wideIndices, u first, u count, u instances, u attributes, then per attribute: u location,
//             u buffer, u format, u stride, u offset, u perInstance; u words, then
//             the values of the shader (CanvasShaderDraw).
//
// Keep this table and the opcodes in step with src/renderer/DisplayList.ts.
class StageDrawable final : public CanvasDrawable {
public:
    enum class Op : uint32_t {
        Quad = 1,
        Geometry = 2,
        MaskPush = 3,
        MaskPop = 4,
        TargetPush = 5,
        TargetPop = 6,
        Shader = 7,
        Copy = 8,
        Branch = 9,
    };

    explicit StageDrawable(GameObject* gameObject) : CanvasDrawable(gameObject) {
    }

    std::string GetName() const override {
        return "Stage";
    }
    void OnAttach() override;
    void OnDetach() override;
    ~StageDrawable() override;

    void Draw(BatchRenderer2D* renderer) override;

    CanvasLayer GetLayer() const override {
        return CanvasLayer::LAYER_UI;
    }

    // Memory for a list of `words`; valid until the next Reserve.
    uint32_t* Reserve(size_t words);
    void Commit(size_t words);
    // Draws the list now, into textures only, instead of with the next frame.
    void DrawNow();

    Scene2D& GetScene();

private:
    void DrawBranch(BatchRenderer2D* renderer, const uint32_t*& word);
    void UseState(BatchRenderer2D* renderer, uint32_t texture, BlendMode blend);
    void Flush(BatchRenderer2D* renderer);

    std::vector<uint32_t> _list;
    size_t _listSize = 0;

    std::unique_ptr<Scene2D> _scene;

    // Triangles waiting to be drawn with _texture and _blend.
    std::vector<BatchVertex> _vertices;
    std::vector<uint32_t> _indices;
    uint32_t _texture = 0;
    BlendMode _blend = BlendMode::Premultiplied;

    std::vector<CanvasTarget> _targets;// textures being drawn into, outermost first
    CanvasShaderDraw _shaderDraw;// kept for its memory
};
