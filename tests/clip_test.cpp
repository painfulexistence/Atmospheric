#include "clip.hpp"
#include <algorithm>
#include <array>
#include <catch2/catch_approx.hpp>
#include <catch2/catch_test_macros.hpp>
#include <cmath>
#include <map>

using Catch::Approx;

namespace {
    std::vector<glm::vec2> Box(float x0, float y0, float x1, float y1) {
        return { { x0, y0 }, { x1, y0 }, { x1, y1 }, { x0, y1 } };
    }

    // A rectangle whose texture coordinates run from 0 to 1 across it.
    Polygon Quad(float x0, float y0, float x1, float y1) {
        Polygon out;
        for (const glm::vec2& p : Box(x0, y0, x1, y1)) {
            BatchVertex v{};
            v.position = { p.x, p.y, 0.0f };
            v.color = glm::vec4(1.0f);
            v.uv = { (p.x - x0) / (x1 - x0), (p.y - y0) / (y1 - y0) };
            out.push_back(v);
        }
        return out;
    }

    float Area(const std::vector<Polygon>& polygons) {
        float area = 0.0f;
        for (const Polygon& polygon : polygons) {
            float twice = 0.0f;
            for (size_t i = 0; i < polygon.size(); ++i) {
                const auto& a = polygon[i].position;
                const auto& b = polygon[(i + 1) % polygon.size()].position;
                twice += a.x * b.y - b.x * a.y;
            }
            area += std::abs(twice) * 0.5f;
        }
        return area;
    }

    float AreaThrough(const Clip& clip, const Polygon& polygon) {
        std::vector<Polygon> out;
        clip.Apply(polygon, out);
        return Area(out);
    }
}// namespace

TEST_CASE("A mask keeps the part inside it", "[clip]") {
    Clip clip;
    clip.AddPiece(Box(5, 5, 20, 20));
    REQUIRE(AreaThrough(clip, Quad(0, 0, 10, 10)) == Approx(25.0f));
    REQUIRE(AreaThrough(clip, Quad(6, 6, 8, 8)) == Approx(4.0f));
    REQUIRE(AreaThrough(clip, Quad(30, 30, 40, 40)) == Approx(0.0f));
}

TEST_CASE("The winding of a piece does not matter", "[clip]") {
    Clip clip;
    auto corners = Box(5, 5, 20, 20);
    std::reverse(corners.begin(), corners.end());
    clip.AddPiece(corners);
    REQUIRE(AreaThrough(clip, Quad(0, 0, 10, 10)) == Approx(25.0f));
}

TEST_CASE("Pieces that overlap are not drawn twice", "[clip]") {
    Clip clip;
    clip.AddPiece(Box(0, 0, 6, 10));
    clip.AddPiece(Box(4, 0, 10, 10));
    REQUIRE(AreaThrough(clip, Quad(0, 0, 10, 10)) == Approx(100.0f));
    REQUIRE(AreaThrough(clip, Quad(0, 0, 20, 10)) == Approx(100.0f));
}

TEST_CASE("An inverse mask keeps the part outside it", "[clip]") {
    Clip clip(true);
    clip.AddPiece(Box(2, 2, 6, 6));
    clip.AddPiece(Box(4, 4, 8, 8));
    // Two squares of 16 that share 4.
    REQUIRE(AreaThrough(clip, Quad(0, 0, 10, 10)) == Approx(100.0f - 28.0f));
}

TEST_CASE("A mask of nothing hides everything, its inverse nothing", "[clip]") {
    REQUIRE(AreaThrough(Clip(), Quad(0, 0, 10, 10)) == Approx(0.0f));
    REQUIRE(AreaThrough(Clip(true), Quad(0, 0, 10, 10)) == Approx(100.0f));
}

TEST_CASE("The picture stays where it was when it is cut", "[clip]") {
    Clip clip;
    clip.AddPiece(Box(5, 0, 7.5f, 10));
    std::vector<Polygon> out;
    clip.Apply(Quad(0, 0, 10, 10), out);
    REQUIRE(!out.empty());
    for (const Polygon& polygon : out) {
        for (const BatchVertex& v : polygon) {
            REQUIRE(v.uv.x == Approx(v.position.x / 10.0f));
            REQUIRE(v.uv.y == Approx(v.position.y / 10.0f));
        }
    }
}

TEST_CASE("Parts share every corner along their common edges", "[clip]") {
    // A disc cut out of a square: cuts end in the middle of their neighbours.
    Clip clip(true);
    std::vector<glm::vec2> disc;
    for (int i = 0; i < 24; ++i) {
        const float angle = static_cast<float>(i) * 6.2831853f / 24.0f;
        disc.emplace_back(50.0f + 31.0f * std::cos(angle), 50.0f + 31.0f * std::sin(angle));
    }
    clip.AddPiece(disc);
    std::vector<Polygon> parts;
    clip.Apply(Quad(0, 0, 100, 100), parts);
    const float area = Area(parts);
    Weld(parts);
    REQUIRE(Area(parts) == Approx(area));

    std::vector<BatchVertex> vertices;
    std::vector<uint32_t> indices;
    for (const Polygon& part : parts)
        Triangulate(part, vertices, indices);
    // Watertight: an edge inside the square belongs to two triangles, one way each.
    std::map<std::array<float, 4>, int> edges;
    for (size_t i = 0; i < indices.size(); i += 3) {
        for (size_t k = 0; k < 3; ++k) {
            const auto& a = vertices[indices[i + k]].position;
            const auto& b = vertices[indices[i + (k + 1) % 3]].position;
            ++edges[{ a.x, a.y, b.x, b.y }];
        }
    }
    int open = 0;
    for (const auto& [edge, count] : edges) {
        const auto& [ax, ay, bx, by] = edge;
        auto isRim = [](float x, float y) {
            const bool isSquare = x == 0.0f || x == 100.0f || y == 0.0f || y == 100.0f;
            return isSquare || std::hypot(x - 50.0f, y - 50.0f) < 31.01f;
        };
        if (!edges.contains({ bx, by, ax, ay }) && !(isRim(ax, ay) && isRim(bx, by))) ++open;
    }
    REQUIRE(open == 0);
}
