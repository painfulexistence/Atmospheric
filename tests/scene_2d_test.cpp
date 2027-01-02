#include "scene_2d.hpp"
#include <catch2/catch_approx.hpp>
#include <catch2/catch_test_macros.hpp>
#include <numbers>
#include <random>

using Catch::Approx;
using Columns = Scene2DColumns;

// The tests never draw, so there are no buffers to let go of.
CanvasShaders::~CanvasShaders() {
}
void CanvasShaders::DestroyBuffer(uint32_t) {
}
void CanvasShaders::DestroyShader(uint32_t) {
}

namespace {
    constexpr uint32_t ROWS = 2048;

    struct Shown {
        uint32_t texture;
        BlendMode blend;
        std::vector<BatchVertex> corners;
    };

    // What the frontend does: rows that are written to, and a note of which.
    struct Stage {
        std::vector<double> place = std::vector<double>(ROWS * Columns::PLACE_STRIDE);
        std::vector<double> extra = std::vector<double>(ROWS * Columns::EXTRA_STRIDE);
        std::vector<uint32_t> look = std::vector<uint32_t>(ROWS * Columns::LOOK_STRIDE);
        std::vector<uint8_t> state = std::vector<uint8_t>(ROWS);
        std::vector<uint32_t> changed = std::vector<uint32_t>(ROWS + 1);
        std::vector<uint32_t> frames = std::vector<uint32_t>(64 * Columns::FRAME_STRIDE);
        std::vector<uint32_t> textures = std::vector<uint32_t>(64);
        uint32_t next = 1;
        CanvasShaders shaders;
        Scene2D scene{ shaders };

        Stage() {
            Columns columns;
            columns.place = place.data();
            columns.extra = extra.data();
            columns.look = look.data();
            columns.state = state.data();
            columns.changed = changed.data();
            columns.frames = frames.data();
            columns.textures = textures.data();
            columns.capacity = ROWS;
            scene.SetColumns(columns);
            // Every frame is a square of 10 on a texture of its own.
            for (uint32_t frame = 1; frame < 40; ++frame) {
                auto* f = reinterpret_cast<float*>(&frames[frame * Columns::FRAME_STRIDE]);
                const std::array<float, 14> entry = { 0, 0, 10, 10, 10, 10, 0, 0, 1, 0, 1, 1, 0, 1 };
                std::copy(entry.begin(), entry.end(), f);
                frames[frame * Columns::FRAME_STRIDE + Columns::FRAME_SLOT] = frame;
                textures[frame] = 100 + frame;
            }
        }

        void Touch(uint32_t node) {
            if (state[node] & Columns::IS_QUEUED) return;
            state[node] |= Columns::IS_QUEUED;
            changed[++changed[0]] = node;
        }
        double& Place(uint32_t node, uint32_t field) {
            Touch(node);
            return place[node * Columns::PLACE_STRIDE + field];
        }
        uint32_t& Look(uint32_t node, uint32_t field) {
            Touch(node);
            return look[node * Columns::LOOK_STRIDE + field];
        }
        void SetBlend(uint32_t node, uint32_t blend) {
            uint32_t& bits = Look(node, Columns::BITS);
            bits = (bits & 0xffu) | (blend << Columns::BLEND_SHIFT);
        }

        uint32_t Container(double x = 0, double y = 0) {
            const uint32_t node = next++;
            Place(node, Columns::X) = x;
            Place(node, Columns::Y) = y;
            Place(node, Columns::SCALE_X) = Place(node, Columns::SCALE_Y) = Place(node, Columns::ALPHA) = 1;
            Look(node, Columns::TINT) = 0xffffff;
            SetBlend(node, Columns::BLEND_INHERITED);
            return node;
        }
        uint32_t Sprite(double x, double y, uint32_t frame = 1) {
            const uint32_t node = Container(x, y);
            Look(node, Columns::BITS) |= Columns::SHOWS_FRAME;
            Look(node, Columns::FRAME) = frame;
            return node;
        }

        std::vector<Shown> Show(uint32_t root, uint32_t run = 0, const Scene2D::Placement& placement = {}) {
            const Scene2D::Prepared prepared = scene.Prepare(root, BlendMode::Alpha);
            REQUIRE(prepared.missing.empty());
            return Polygons(root, run, placement);
        }
        std::vector<Shown> Polygons(uint32_t root, uint32_t run = 0, const Scene2D::Placement& placement = {}) {
            std::vector<Shown> out;
            scene.ForEachPolygon(
                root, run, placement, [&](uint32_t texture, BlendMode blend, const BatchVertex* corners, size_t count) {
                    out.push_back({ texture, blend, { corners, corners + count } });
                }
            );
            return out;
        }
    };

    void RequireAt(const Shown& shown, float x, float y) {
        REQUIRE(shown.corners[0].position.x == Approx(x).margin(1e-4));
        REQUIRE(shown.corners[0].position.y == Approx(y).margin(1e-4));
    }
}// namespace

TEST_CASE("children are placed, tinted and blended by what is above them", "[scene]") {
    Stage stage;
    const uint32_t root = stage.Container(1000, 1000);// the root's own place is up to whoever draws it
    const uint32_t parent = stage.Container(100, 50);
    const uint32_t child = stage.Sprite(5, 0);
    stage.scene.SetChildren(root, std::array{ parent });
    stage.scene.SetChildren(parent, std::array{ child });
    stage.Place(parent, Columns::SCALE_X) = 2;
    stage.Place(parent, Columns::ALPHA) = 0.5;
    stage.Look(parent, Columns::TINT) = 0xff8000;
    stage.SetBlend(parent, static_cast<uint32_t>(BlendMode::Additive));

    auto shown = stage.Show(root);
    REQUIRE(shown.size() == 1);
    RequireAt(shown[0], 110, 50);
    REQUIRE(shown[0].corners[2].position.x == Approx(130));
    REQUIRE(shown[0].blend == BlendMode::Additive);
    REQUIRE(shown[0].texture == 101);
    REQUIRE(shown[0].corners[0].color.a == Approx(0.5).margin(0.01));
    REQUIRE(shown[0].corners[0].color.g == Approx(0.25).margin(0.01));

    // Only the parent is written to, and the child goes with it.
    stage.Place(parent, Columns::ROTATION) = std::numbers::pi / 2;
    shown = stage.Show(root);
    RequireAt(shown[0], 100, 60);

    Scene2D::Placement placement;
    placement.origin = { 7, 0 };
    placement.color = glm::vec4(0.5f);
    shown = stage.Polygons(root, 0, placement);
    RequireAt(shown[0], 107, 60);
    REQUIRE(shown[0].corners[0].color.a == Approx(0.25).margin(0.01));
}

TEST_CASE("what is hidden leaves with all that is below it, and comes back", "[scene]") {
    Stage stage;
    const uint32_t root = stage.Container();
    const uint32_t group = stage.Container(10, 0);
    const uint32_t inner = stage.Sprite(1, 0);
    const uint32_t last = stage.Sprite(2, 0);
    stage.scene.SetChildren(root, std::array{ group, last });
    stage.scene.SetChildren(group, std::array{ inner });
    REQUIRE(stage.Show(root).size() == 2);

    stage.Look(group, Columns::BITS) |= Columns::IS_HIDDEN;
    REQUIRE(stage.Show(root).size() == 1);
    stage.Place(inner, Columns::X) = 3;// moved while nobody sees it
    REQUIRE(stage.Show(root).size() == 1);
    stage.Look(group, Columns::BITS) &= ~Columns::IS_HIDDEN;
    auto shown = stage.Show(root);
    REQUIRE(shown.size() == 2);
    RequireAt(shown[0], 13, 0);

    stage.Place(group, Columns::ALPHA) = 0;
    REQUIRE(stage.Show(root).size() == 1);
}

TEST_CASE("groups split the children of the root, and are not drawn with them", "[scene]") {
    Stage stage;
    const uint32_t root = stage.Container();
    const std::array children = { stage.Sprite(0, 0), stage.Sprite(1, 0), stage.Sprite(2, 0) };
    stage.Look(children[1], Columns::BITS) |= Columns::IS_GROUP;
    stage.scene.SetChildren(root, children);
    auto before = stage.Show(root, 0);
    auto after = stage.Polygons(root, 1);
    REQUIRE(before.size() == 1);
    REQUIRE(after.size() == 1);
    RequireAt(before[0], 0, 0);
    RequireAt(after[0], 2, 0);
    REQUIRE(stage.Polygons(root, 2).empty());
}

TEST_CASE("what is stale is asked for, by its place in the tree", "[scene]") {
    Stage stage;
    const uint32_t root = stage.Container();
    const uint32_t first = stage.Sprite(0, 0);
    const uint32_t group = stage.Container();
    const uint32_t view = stage.Container(4, 5);
    stage.Look(view, Columns::BITS) |= Columns::IS_STALE;
    stage.scene.SetChildren(root, std::array{ first, group });
    stage.scene.SetChildren(group, std::array{ view });

    auto missing = stage.scene.Prepare(root, BlendMode::Alpha).missing;
    REQUIRE(std::vector(missing.begin(), missing.end()) == std::vector<uint32_t>{ 2, 1, 0 });

    Scene2DGeometry geometry;
    geometry.positions = { { 0, 0 }, { 1, 0 }, { 0, 1 } };
    geometry.uvs.resize(3);
    geometry.indices = { 0, 1, 2 };
    stage.scene.SetGeometry(3, geometry);
    Scene2DGeometry::Part part;
    part.indexCount = 3;
    part.slot = Scene2D::NO_SLOT;
    stage.scene.SetParts(3, { part });
    uint32_t& bits = stage.Look(view, Columns::BITS);
    bits = (bits & ~Columns::IS_STALE) | Columns::SHOWS_GEOMETRY;
    stage.Look(view, Columns::GEOMETRY) = 3;
    auto shown = stage.Show(root);
    REQUIRE(shown.size() == 2);
    REQUIRE(shown[1].corners.size() == 3);
    REQUIRE(shown[1].texture == 0);
    RequireAt(shown[1], 4, 5);

    // Other triangles under the same number.
    geometry.positions[0] = { -1, 0 };
    stage.scene.SetGeometry(3, geometry);
    stage.scene.SetParts(3, { part });
    RequireAt(stage.Show(root)[1], 3, 5);
}

TEST_CASE("a texture that changes is seen wherever it is shown", "[scene]") {
    Stage stage;
    const uint32_t root = stage.Container();
    std::vector<uint32_t> children;
    for (uint32_t i = 0; i < 39; ++i)// more than fit in one batch
        children.push_back(stage.Sprite(i, 0, i % 39 + 1));
    stage.scene.SetChildren(root, children);
    REQUIRE(stage.Show(root).size() == 39);
    reinterpret_cast<float*>(&stage.frames[20 * Columns::FRAME_STRIDE])[0] = -5;
    stage.scene.FrameChanged(20);
    auto shown = stage.Show(root);
    RequireAt(shown[19], 14, 0);
    REQUIRE(shown[19].texture == 120);
    stage.textures[20] = 7;
    REQUIRE(stage.Show(root)[19].texture == 7);
}

TEST_CASE("after any changes the tree is what a new one would be", "[scene]") {
    std::mt19937 random(7);
    auto upTo = [&](uint32_t n) { return static_cast<uint32_t>(random() % n); };
    Stage stage;
    const uint32_t root = stage.Container();
    std::vector<std::vector<uint32_t>> children(ROWS);
    std::vector<uint32_t> parents(ROWS);
    std::vector<uint32_t> nodes;
    auto tell = [&](uint32_t node) { stage.scene.SetChildren(node, children[node]); };
    auto isBelow = [&](uint32_t node, uint32_t top) {
        while (node != root && node != top)
            node = parents[node];
        return node == top;
    };
    for (int step = 0; step < 3000; ++step) {
        const uint32_t kind = upTo(10);
        if (nodes.size() < 5 || (kind == 0 && nodes.size() < 200)) {
            const uint32_t node = stage.Sprite(upTo(100), upTo(100), 1 + upTo(39));
            const uint32_t parent = nodes.empty() || upTo(3) == 0 ? root : nodes[upTo(nodes.size())];
            nodes.push_back(node);
            parents[node] = parent;
            children[parent].insert(children[parent].begin() + upTo(children[parent].size() + 1), node);
            tell(parent);
            continue;
        }
        const uint32_t node = nodes[upTo(nodes.size())];
        if (kind == 1) {// to another parent
            const uint32_t parent = upTo(2) ? root : nodes[upTo(nodes.size())];
            if (parent != root && isBelow(parent, node)) continue;
            std::erase(children[parents[node]], node);
            tell(parents[node]);
            children[parent].push_back(node);
            parents[node] = parent;
            tell(parent);
        } else if (kind == 2) {
            stage.Look(node, Columns::BITS) ^= Columns::IS_HIDDEN;
        } else if (kind == 3) {
            stage.Place(node, Columns::ALPHA) = upTo(3) * 0.5;
        } else if (kind == 4) {
            stage.SetBlend(node, upTo(3) ? Columns::BLEND_INHERITED : upTo(4));
        } else if (kind == 5) {
            stage.Look(node, Columns::FRAME) = 1 + upTo(39);
        } else if (kind == 6) {
            stage.Look(node, Columns::BITS) ^= Columns::SHOWS_FRAME;
        } else {
            stage.Place(node, upTo(5)) = upTo(7);
        }
        if (step % 7) continue;

        const auto shown = stage.Show(root);
        // The same rows, seen for the first time.
        Scene2D fresh(stage.shaders);
        Stage& s = stage;
        Columns columns{ s.place.data(),   s.extra.data(), s.look.data(),   s.state.data(),
                         s.changed.data(), ROWS,           s.frames.data(), s.textures.data() };
        fresh.SetColumns(columns);
        fresh.SetChildren(root, children[root]);
        for (uint32_t n : nodes)
            fresh.SetChildren(n, children[n]);
        REQUIRE(fresh.Prepare(root, BlendMode::Alpha).missing.empty());
        size_t at = 0;
        bool isSame = true;
        fresh.ForEachPolygon(root, 0, {}, [&](uint32_t texture, BlendMode blend, const BatchVertex* corners, size_t n) {
            isSame = isSame && at < shown.size() && shown[at].texture == texture && shown[at].blend == blend;
            for (size_t k = 0; isSame && k < n; ++k)
                isSame = shown[at].corners[k].position == corners[k].position
                         && shown[at].corners[k].color == corners[k].color;
            ++at;
        });
        INFO("step " << step);
        REQUIRE(isSame);
        REQUIRE(at == shown.size());
    }
}
