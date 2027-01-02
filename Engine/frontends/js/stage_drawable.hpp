#pragma once
#include "Atmospheric/batch_renderer_2d.hpp"
#include "Atmospheric/canvas_drawable.hpp"
#include "Atmospheric/canvas_shader.hpp"
#include "clip.hpp"
#include <glm/vec2.hpp>
#include <unordered_map>
#include <vector>

// Triangles JavaScript uploads once and draws by id (a Graphics or a Mesh).
struct StageGeometry {
    std::vector<glm::vec2> positions;
    std::vector<glm::vec2> uvs;
    std::vector<uint32_t> indices;
};

// Draws the 2D scene tree of the JavaScript frontend.
//
// The tree lives in JavaScript. Every frame it is flattened, back to front, into
// one list of 32-bit words written straight into this object's memory, so a
// frame costs one call into the engine however many objects it holds. The list
// is a run of operations, each an opcode followed by its words (f = float32,
// u = uint32; colours are 0xAABBGGRR, not multiplied by their alpha):
//
//   Quad      u texture, u blend, u colour, f x0 y0 … x3 y3, f u0 v0 … u3 v3
//   Geometry  u geometry, u firstIndex, u indexCount, u texture, u blend,
//             u colour, f a b c d tx ty
//   ClipPush  u inverse, u pieces, then per piece: u points, f x0 y0 x1 y1 …
//   ClipPop
//   TargetPush u texture, u width, u height, u clear, f r g b a, f x y w h
//             Draws into the first width × height pixels of a canvas texture, which
//             show the rectangle x y w h. Masks outside do not reach in. The colour
//             to clear with is multiplied by its alpha.
//   TargetPop
//   Copy      u texture, i x, i y, i width, i height
//             Takes that part of what is being drawn on, in pixels from its top left,
//             as it is so far (CanvasCopy).
//   Shader    u shader, u blend, u flags, i depthBias, u topology, u indexBuffer,
//             u wideIndices, u first, u count, u instances, u attributes, then per attribute: u location,
//             u buffer, u format, u stride, u offset, u perInstance; u words, then
//             the values of the shader (CanvasShaderDraw). Masks do not cut it.
//
// Keep this table and the opcodes in step with src/renderer/DisplayList.ts.
class StageDrawable final : public CanvasDrawable {
public:
    enum class Op : uint32_t {
        Quad = 1,
        Geometry = 2,
        ClipPush = 3,
        ClipPop = 4,
        TargetPush = 5,
        TargetPop = 6,
        Shader = 7,
        Copy = 8,
    };

    explicit StageDrawable(GameObject* gameObject) : CanvasDrawable(gameObject) {
    }

    std::string GetName() const override {
        return "Stage";
    }
    void OnAttach() override;
    void OnDetach() override;

    void Draw(BatchRenderer2D* renderer) override;

    CanvasLayer GetLayer() const override {
        return CanvasLayer::LAYER_UI;
    }

    // Memory for a list of `words`; valid until the next Reserve.
    uint32_t* Reserve(size_t words);
    void Commit(size_t words);
    // Draws the list now, into textures only, instead of with the next frame.
    void DrawNow();

    uint32_t CreateGeometry();
    void SetGeometry(uint32_t id, StageGeometry geometry);
    void DestroyGeometry(uint32_t id);

private:
    void AppendMasked(std::vector<Polygon> polygons);
    void UseState(BatchRenderer2D* renderer, uint32_t texture, BlendMode blend);
    void Flush(BatchRenderer2D* renderer);

    std::vector<uint32_t> _list;
    size_t _listSize = 0;

    std::unordered_map<uint32_t, StageGeometry> _geometries;
    uint32_t _nextGeometry = 1;

    // Triangles waiting to be drawn with _texture and _blend.
    std::vector<BatchVertex> _vertices;
    std::vector<uint32_t> _indices;
    uint32_t _texture = 0;
    BlendMode _blend = BlendMode::Premultiplied;

    std::vector<Clip> _clips;// nested masks, outermost first

    // Textures being drawn into, and the masks that wait outside them.
    struct Target {
        CanvasTarget target;
        std::vector<Clip> clipsOutside;
    };
    std::vector<Target> _targets;
    CanvasShaderDraw _shaderDraw;// kept for its memory
};
