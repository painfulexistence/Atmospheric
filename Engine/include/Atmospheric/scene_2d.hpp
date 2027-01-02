#pragma once
#include "batch_renderer_2d.hpp"
#include "canvas_shader.hpp"
#include <array>
#include <cstdint>
#include <glm/glm.hpp>
#include <span>
#include <unordered_map>
#include <vector>

// What a 2D scene is made of, as columns indexed by the number of a node. Whoever
// owns the scene (the JavaScript frontend, a game in C++) keeps the memory and
// writes to it directly: moving a node is writing one number. Scene2D reads it.
//
// Keep this in step with frontends/js/src/scene/nodes.ts.
struct Scene2DColumns {
    enum Place : uint32_t { X, Y, SCALE_X, SCALE_Y, ROTATION, PIVOT_X, PIVOT_Y, ALPHA, PLACE_STRIDE };
    // Only read for nodes with HAS_EXTRA.
    enum Extra : uint32_t { SKEW_X, SKEW_Y, ORIGIN_X, ORIGIN_Y, ANCHOR_X, ANCHOR_Y, EXTRA_STRIDE = 8 };
    enum Look : uint32_t { TINT, BITS, FRAME, GEOMETRY, LOOK_STRIDE };
    enum Bits : uint32_t {
        IS_HIDDEN = 1u << 0u,
        IS_GROUP = 1u << 1u,// drawn by itself: trees of other nodes leave it out
        ROUNDS_PIXELS = 1u << 2u,
        HAS_EXTRA = 1u << 3u,
        SHOWS_FRAME = 1u << 4u,// a rectangle with a part of a texture
        SHOWS_GEOMETRY = 1u << 5u,
        IS_STALE = 1u << 6u,// what it shows has to be described again before it is drawn
        BLEND_SHIFT = 8,// BlendMode, or BLEND_INHERITED
    };
    static constexpr uint32_t BLEND_INHERITED = 255;
    // A part of a texture: where its corners are, before the anchor; the size the
    // anchor is a part of; its texture coordinates, and the slot of its texture.
    enum Frame : uint32_t { FRAME_BOX, FRAME_SIZE = 4, FRAME_UVS = 6, FRAME_SLOT = 14, FRAME_STRIDE = 16 };
    static constexpr uint8_t IS_QUEUED = 1;

    const double* place = nullptr;
    const double* extra = nullptr;
    const uint32_t* look = nullptr;
    uint8_t* state = nullptr;// IS_QUEUED for the nodes in `changed`
    uint32_t* changed = nullptr;// how many, and then the nodes that were written to
    uint32_t capacity = 0;// of nodes
    const uint32_t* frames = nullptr;// floats, but for the slots
    const uint32_t* textures = nullptr;// the texture in each slot, 0 for none, and IS_NEAREST
    static constexpr uint32_t IS_NEAREST = 1u << 31u;// shown in hard squares when enlarged
};

// Triangles that nodes show, kept until they are replaced.
struct Scene2DGeometry {
    struct Part {
        uint32_t firstIndex = 0;
        uint32_t indexCount = 0;
        uint32_t slot = 0;// NO_SLOT for plain white
        uint32_t tint = 0xffffff;
        float alpha = 1.0f;
        // The vertices it uses; filled in by SetParts.
        uint32_t firstVertex = 0;
        uint32_t vertexCount = 0;
    };
    std::vector<glm::vec2> positions;
    std::vector<glm::vec2> uvs;
    std::vector<uint32_t> indices;
    std::vector<Part> parts;
    uint32_t version = 0;
    // On the GPU, when there is too much of it to transform here.
    uint32_t positionBuffer = 0;
    uint32_t paintBuffer = 0;
    uint32_t indexBuffer = 0;
    uint32_t uploaded = 0;// the version in the buffers
};

// Keeps 2D scenes ready to draw. A tree is a node with everything below it, without
// the groups in there. Its vertices stay on the GPU; only what changed is worked out
// and sent again, so a scene that stands still costs next to nothing, and moving the
// node on top of a tree never more than that.
class Scene2D {
public:
    static constexpr uint32_t NONE = UINT32_MAX;
    static constexpr uint32_t NO_SLOT = UINT32_MAX;

    explicit Scene2D(CanvasShaders& shaders) : _shaders(shaders) {
    }
    ~Scene2D();
    Scene2D(const Scene2D&) = delete;
    Scene2D& operator=(const Scene2D&) = delete;

    void SetColumns(const Scene2DColumns& columns);
    void SetChildren(uint32_t node, std::span<const uint32_t> children);
    // Forgets nodes, whose numbers can then be used for others.
    void Release(uint32_t node);
    // The entry of a frame, or its slot, is another one now.
    void FrameChanged(uint32_t frame);

    void SetGeometry(uint32_t id, Scene2DGeometry geometry);
    void SetParts(uint32_t id, std::vector<Scene2DGeometry::Part> parts);
    void DestroyGeometry(uint32_t id);
    const Scene2DGeometry* GetGeometry(uint32_t id) const;

    struct Prepared {
        // Stale nodes that would be drawn: for each, how deep it is below the root, and
        // then which child to take at every step. Describe them and prepare again.
        std::span<const uint32_t> missing;
        std::span<const uint32_t> slots;// of the textures it is drawn with
    };
    // Brings the tree below `root` up to date. `blend` is what its nodes inherit.
    Prepared Prepare(uint32_t root, BlendMode blend);

    // Where a tree goes: from it to the target in pixels, and from there to clip space.
    struct Placement {
        glm::vec2 xAxis = { 1.0f, 0.0f };
        glm::vec2 yAxis = { 0.0f, 1.0f };
        glm::vec2 origin = { 0.0f, 0.0f };
        glm::vec2 projectionScale = { 1.0f, 1.0f };
        glm::vec2 projectionOffset = { 0.0f, 0.0f };
        glm::vec4 color = glm::vec4(1.0f);// multiplied by its alpha
    };
    // Draws a prepared tree. The groups among the children of the root split it into
    // runs, from 0 to the number of groups.
    void Draw(BatchRenderer2D& renderer, uint32_t root, uint32_t run, const Placement& placement);

    // The same as convex polygons, without a graphics card: for tests.
    template<typename Callback>// (uint32_t texture, BlendMode, const BatchVertex*, size_t count)
    void ForEachPolygon(uint32_t root, uint32_t run, const Placement& placement, Callback&& callback) const;

    // Call once for every frame: lets go of trees that are not drawn any more.
    void NextFrame();

private:
    // A vertex is a position and this, in two buffers: most of the time things only move.
    struct Paint {
        glm::vec2 uv;
        uint32_t color;// not multiplied by its alpha
        uint8_t texture;// in the batch; NO_TEXTURE for white
        uint8_t roundsPixels;
        uint16_t unused;
    };
    static constexpr uint32_t MAX_TEXTURES = 16;
    static constexpr uint8_t NO_TEXTURE = 255;
    // From here on a part is drawn from buffers of its own.
    static constexpr uint32_t LARGE_PART = 1500;

    // A node as it is in its tree.
    struct Placed {
        double a, b, c, d, tx, ty;
        float alpha;
        uint32_t tint;
        uint8_t blend;
        bool isShown;
        bool roundsPixels;
    };
    struct Layout {
        uint32_t firstVertex = NONE;
        uint32_t content = NONE;// the frame or the geometry
        uint32_t version = 0;// of the geometry
        uint32_t texture = 0;// its place in the batch, or in _partTextures
        uint32_t batch = 0;
        bool isGeometry = false;
    };
    struct Batch {
        uint32_t firstIndex = 0;
        uint32_t indexCount = 0;
        uint8_t blend = 0;
        uint32_t textureCount = 0;
        std::array<uint32_t, MAX_TEXTURES> slots{};
        // One large part, drawn from the buffers of its geometry.
        uint32_t largeNode = NONE;// in the order of the tree
        uint32_t largePart = 0;
    };
    struct Run {
        uint32_t firstNode = 0;
        uint32_t endNode = 0;
        uint32_t firstBatch = 0;
        uint32_t endBatch = 0;
    };
    static constexpr uint8_t MOVED = 1;
    static constexpr uint8_t REPAINTED = 2;
    using Ranges = std::vector<std::pair<uint32_t, uint32_t>>;// first and end
    struct Tree {
        // In the order they are drawn in; each with the ones below it right after it.
        std::vector<uint32_t> nodes;
        std::vector<uint32_t> parents;// NONE for the children of the root
        std::vector<uint32_t> ends;
        std::vector<uint32_t> childIndex;
        std::vector<Placed> placed;
        std::vector<Layout> layouts;
        std::vector<uint8_t> isDirty;// it, and with it all below, has to be placed again; REPAINTED for more
        std::vector<uint8_t> rewrites;// MOVED and REPAINTED: what of its vertices to write again
        std::vector<Run> runs;
        std::vector<Batch> batches;
        std::vector<uint8_t> partTextures;
        std::vector<glm::vec2> positions;
        std::vector<Paint> paints;
        std::vector<uint32_t> indices;
        Ranges movedRanges;// of vertices to send
        Ranges paintedRanges;
        std::vector<uint32_t> missing;
        std::vector<uint32_t> slots;
        uint32_t positionBuffer = 0;
        uint32_t paintBuffer = 0;
        uint32_t indexBuffer = 0;
        uint8_t blend = 0;
        bool isOwner = false;// its nodes know it; otherwise it is made anew every time
        bool hasNewStructure = true;
        bool needsBuild = true;
        bool hasNewIndices = true;
        bool hasDirty = false;
        bool hasRewrites = false;
        uint32_t lastFrame = 0;
    };
    struct Turn {
        double rotation = 0.0;
        double cos = 1.0;
        double sin = 0.0;
    };

    uint32_t BitsOf(uint32_t node) const {
        return _columns.look[node * Scene2DColumns::LOOK_STRIDE + Scene2DColumns::BITS];
    }
    void TakeChanges();
    void MarkStructure(uint32_t node);
    void MarkChangedContent();
    void Disown(Tree& tree, uint32_t root);
    void Flatten(Tree& tree, uint32_t root);
    void Place(Tree& tree);
    uint8_t PlaceOne(Tree& tree, uint32_t i);
    uint8_t CheckContent(Tree& tree, uint32_t i);
    void Build(Tree& tree);
    uint8_t TextureIn(Tree& tree, Run& run, uint8_t blend, uint32_t slot, uint32_t& batch);
    static void Extend(Ranges& ranges, uint32_t first, uint32_t count);
    void Write(Tree& tree, uint32_t i, uint8_t what);
    void Upload(Tree& tree);
    void UploadPart(uint32_t buffer, Ranges& ranges, const void* data, size_t stride);
    void UploadGeometry(Scene2DGeometry& geometry);
    struct BatchShader;
    const BatchShader& ShaderFor(uint32_t textureCount);
    void Free(Tree& tree, uint32_t root);
    uint32_t TextureOf(uint32_t slot) const;
    uint32_t FrameSlot(uint32_t frame) const;
    static uint32_t ColorOf(const Placed& placed, const Scene2DGeometry::Part& part);

    CanvasShaders& _shaders;
    Scene2DColumns _columns;
    std::vector<std::vector<uint32_t>> _children;
    std::vector<uint32_t> _treeOf;// the root of the tree that owns a node, or NONE
    std::vector<uint32_t> _indexOf;// in that tree
    std::vector<Turn> _turns;
    std::unordered_map<uint32_t, Tree> _trees;// by root
    std::unordered_map<uint32_t, Scene2DGeometry> _geometries;
    std::vector<uint8_t> _changedFrames;
    bool _hasChangedContent = false;
    uint32_t _frame = 0;

    // Most batches show one texture or a few, and every one that is bound takes time.
    struct BatchShader {
        uint32_t textureCount = 0;
        uint32_t id = 0;
        std::vector<uint32_t> valueKinds;// what it wants, in order
    };
    std::array<BatchShader, 3> _batchShaders = {
        { { .textureCount = 1 }, { .textureCount = 4 }, { .textureCount = MAX_TEXTURES } }
    };
    CanvasShaderDraw _draw;
};

template<typename Callback>
void Scene2D::ForEachPolygon(uint32_t root, uint32_t run, const Placement& placement, Callback&& callback) const {
    auto it = _trees.find(root);
    if (it == _trees.end() || run >= it->second.runs.size()) return;
    const Tree& tree = it->second;
    const Run& range = tree.runs[run];

    auto place = [&](const glm::vec2& position, const glm::vec2& uv, uint32_t color, bool roundsPixels) {
        glm::vec2 p = placement.xAxis * position.x + placement.yAxis * position.y + placement.origin;
        if (roundsPixels) p = glm::floor(p + 0.5f);
        const float alpha = static_cast<float>(color >> 24u) / 255.0f;
        const auto rgb = glm::vec3(color & 0xffu, (color >> 8u) & 0xffu, (color >> 16u) & 0xffu) / 255.0f;
        BatchVertex v;
        v.position = glm::vec3(p, 0.0f);
        v.color = glm::vec4(rgb * alpha, alpha) * placement.color;
        v.uv = uv;
        v.entityID = 0.0f;
        return v;
    };
    auto at = [&](uint32_t vertex) {
        const Paint& paint = tree.paints[vertex];
        return place(tree.positions[vertex], paint.uv, paint.color, paint.roundsPixels != 0);
    };

    for (uint32_t i = range.firstNode; i < range.endNode; ++i) {
        const Layout& layout = tree.layouts[i];
        if (layout.firstVertex == NONE) continue;
        const Placed& placed = tree.placed[i];
        const auto blend = static_cast<BlendMode>(placed.blend);
        if (!layout.isGeometry) {
            std::array<BatchVertex, 4> corners;
            for (uint32_t k = 0; k < 4; ++k)
                corners[k] = at(layout.firstVertex + k);
            callback(TextureOf(FrameSlot(layout.content)), blend, corners.data(), corners.size());
            continue;
        }
        const Scene2DGeometry* geometry = GetGeometry(layout.content);
        if (!geometry) continue;
        uint32_t first = layout.firstVertex;
        for (const Scene2DGeometry::Part& part : geometry->parts) {
            const bool isLarge = part.vertexCount >= LARGE_PART;
            auto corner = [&](uint32_t index) {
                if (!isLarge) return at(first + index - part.firstVertex);
                const glm::dvec2 p = geometry->positions[index];
                return place(
                    { placed.a * p.x + placed.c * p.y + placed.tx, placed.b * p.x + placed.d * p.y + placed.ty },
                    geometry->uvs[index],
                    ColorOf(placed, part),
                    false
                );
            };
            const uint32_t texture = TextureOf(part.slot);
            for (uint32_t k = part.firstIndex; k + 2 < part.firstIndex + part.indexCount; k += 3) {
                const std::array<BatchVertex, 3> corners = { corner(geometry->indices[k]),
                                                             corner(geometry->indices[k + 1]),
                                                             corner(geometry->indices[k + 2]) };
                callback(texture, blend, corners.data(), corners.size());
            }
            if (!isLarge) first += part.vertexCount;
        }
    }
}
