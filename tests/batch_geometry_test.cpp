#include "batch_geometry.hpp"
#include <catch2/catch_test_macros.hpp>

namespace {
    // What BatchRenderer2D stages: vertices, indices and the texture slots.
    struct Staged {
        std::vector<BatchVertex> vertices;
        std::vector<uint32_t> indices;
        std::vector<uint32_t> slots = { 0, 101, 102 };

        // A quad whose first corner is at x, so it can be told apart later.
        void Quad(float x, uint32_t slot) {
            const auto base = static_cast<uint32_t>(vertices.size());
            for (int i = 0; i < 4; ++i) {
                BatchVertex v{};
                v.position = { x + static_cast<float>(i) * 0.1f, 0.0f, 0.0f };
                v.texIndex = static_cast<float>(slot);
                vertices.push_back(v);
            }
            for (uint32_t i : { 0u, 1u, 2u, 2u, 3u, 0u })
                indices.push_back(base + i);
        }

        std::vector<BatchDrawCommand> Commands(BlendMode blend = BlendMode::Alpha) const {
            std::vector<BatchDrawCommand> out;
            AppendDrawCommands(
                vertices.data(),
                static_cast<uint32_t>(vertices.size()),
                indices.data(),
                static_cast<uint32_t>(indices.size()),
                slots.data(),
                static_cast<uint32_t>(slots.size()),
                blend,
                out
            );
            return out;
        }
    };

    std::vector<uint32_t> Textures(const std::vector<BatchDrawCommand>& commands) {
        std::vector<uint32_t> ids;
        for (const auto& c : commands)
            ids.push_back(c.textureID);
        return ids;
    }

    // The corners a triangle list draws, in order.
    std::vector<float> Corners(const std::vector<BatchVertex>& vertices, const std::vector<uint32_t>& indices) {
        std::vector<float> xs;
        for (uint32_t i : indices)
            xs.push_back(vertices.at(i).position.x);
        return xs;
    }
}// namespace

TEST_CASE("draw commands keep the order things were drawn in", "[batch]") {
    Staged s;
    s.Quad(0, 1);
    s.Quad(10, 2);
    s.Quad(20, 1);// on top of the second one, though it shares the first one's texture

    const auto commands = s.Commands();
    REQUIRE(Textures(commands) == std::vector<uint32_t>{ 101, 102, 101 });

    std::vector<float> drawn;
    for (const auto& c : commands)
        for (float x : Corners(c.vertices, c.indices))
            drawn.push_back(x);
    REQUIRE(drawn == Corners(s.vertices, s.indices));
}

TEST_CASE("neighbours with one texture stay in one command", "[batch]") {
    Staged s;
    s.Quad(0, 1);
    s.Quad(10, 1);
    s.Quad(20, 0);

    const auto commands = s.Commands(BlendMode::Additive);
    REQUIRE(Textures(commands) == std::vector<uint32_t>{ 101, 0 });
    CHECK(commands[0].vertices.size() == 8);// shared corners are not copied twice
    CHECK(commands[0].indices.size() == 12);
    CHECK(commands[0].blendMode == BlendMode::Additive);
}

TEST_CASE("a later batch goes after the ones already closed", "[batch]") {
    Staged first;
    first.Quad(0, 1);
    Staged second;
    second.slots = { 0, 201 };// a new batch hands out its slots again
    second.Quad(10, 1);

    auto commands = first.Commands();
    AppendDrawCommands(
        second.vertices.data(), 4, second.indices.data(), 6, second.slots.data(), 2, BlendMode::Screen, commands
    );
    REQUIRE(Textures(commands) == std::vector<uint32_t>{ 101, 201 });
    CHECK(commands[0].blendMode == BlendMode::Alpha);
    CHECK(commands[1].blendMode == BlendMode::Screen);
}

TEST_CASE("geometry too big for a batch is cut into pieces that fit", "[batch]") {
    Staged s;
    for (int i = 0; i < 25; ++i)
        s.Quad(static_cast<float>(i) * 10, 1);

    struct Limits {
        uint32_t vertices;
        uint32_t indices;
    };
    // By vertices, by indices, and where a quad is cut between its triangles.
    for (const Limits max : { Limits{ 16, 600 }, Limits{ 400, 24 }, Limits{ 400, 9 } }) {
        std::vector<float> drawn;
        int pieces = 0;
        SplitGeometry(s.vertices, s.indices, max.vertices, max.indices, [&](const auto& vertices, const auto& indices) {
            pieces++;
            CHECK(vertices.size() <= max.vertices);
            CHECK(indices.size() <= max.indices);
            CHECK_FALSE(indices.empty());
            for (float x : Corners(vertices, indices))
                drawn.push_back(x);
        });
        CHECK(pieces > 1);
        CHECK(drawn == Corners(s.vertices, s.indices));
    }
}
