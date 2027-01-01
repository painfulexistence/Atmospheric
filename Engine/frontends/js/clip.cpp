#include "clip.hpp"
#include <algorithm>
#include <cmath>
#include <glm/geometric.hpp>

static float Cross(const glm::vec2& a, const glm::vec2& b) {
    return a.x * b.y - a.y * b.x;
}

static BatchVertex Mix(const BatchVertex& a, const BatchVertex& b, float t) {
    BatchVertex v = a;
    v.position = glm::mix(a.position, b.position, t);
    v.color = glm::mix(a.color, b.color, t);
    v.uv = glm::mix(a.uv, b.uv, t);
    return v;
}

// Cuts a polygon along the line from `from` to `to`: `left` gets the part on its
// left (in a y-up world), `right` the rest. Either may come out empty.
static void Split(const Polygon& polygon, const glm::vec2& from, const glm::vec2& to, Polygon& left, Polygon& right) {
    left.clear();
    right.clear();
    const glm::vec2 edge = to - from;
    auto side = [&](const BatchVertex& v) { return Cross(edge, glm::vec2(v.position) - from); };

    for (size_t i = 0; i < polygon.size(); ++i) {
        const BatchVertex& a = polygon[i];
        const BatchVertex& b = polygon[(i + 1) % polygon.size()];
        const float sideA = side(a);
        const float sideB = side(b);
        if (sideA >= 0.0f) left.push_back(a);
        if (sideA <= 0.0f) right.push_back(a);
        if ((sideA > 0.0f && sideB < 0.0f) || (sideA < 0.0f && sideB > 0.0f)) {
            const BatchVertex cut = Mix(a, b, sideA / (sideA - sideB));
            left.push_back(cut);
            right.push_back(cut);
        }
    }
    // A polygon that only touches the line leaves a point or an edge behind.
    if (left.size() < 3) left.clear();
    if (right.size() < 3) right.clear();
}

void Clip::AddPiece(std::vector<glm::vec2> corners) {
    if (corners.size() < 3) return;
    float area = 0.0f;
    Piece piece{ .min = corners[0], .max = corners[0] };
    for (size_t i = 0; i < corners.size(); ++i) {
        area += Cross(corners[i], corners[(i + 1) % corners.size()]);
        piece.min = glm::min(piece.min, corners[i]);
        piece.max = glm::max(piece.max, corners[i]);
    }
    if (area == 0.0f) return;
    if (area < 0.0f) std::reverse(corners.begin(), corners.end());
    piece.corners = std::move(corners);
    _pieces.push_back(std::move(piece));
}

void Clip::Apply(Polygon polygon, std::vector<Polygon>& out) const {
    // Parts no piece has covered yet. What a piece covers leaves this list, so
    // overlapping pieces never draw anything twice.
    std::vector<Polygon> uncovered;
    uncovered.push_back(std::move(polygon));
    std::vector<Polygon> next;
    Polygon left;
    Polygon right;

    for (const Piece& piece : _pieces) {
        next.clear();
        for (Polygon& part : uncovered) {
            glm::vec2 min = part[0].position;
            glm::vec2 max = min;
            for (const BatchVertex& v : part) {
                min = glm::min(min, glm::vec2(v.position));
                max = glm::max(max, glm::vec2(v.position));
            }
            if (min.x >= piece.max.x || max.x <= piece.min.x || min.y >= piece.max.y || max.y <= piece.min.y) {
                next.push_back(std::move(part));
                continue;
            }
            // Cut by one edge after the other; what remains at the end is inside.
            const size_t count = piece.corners.size();
            const Polygon whole = part;
            const size_t before = next.size();
            for (size_t i = 0; i < count && !part.empty(); ++i) {
                Split(part, piece.corners[i], piece.corners[(i + 1) % count], left, right);
                if (!right.empty()) next.push_back(right);
                part = left;
            }
            if (part.empty()) {
                // The piece misses it after all: leave it in one part.
                next.resize(before);
                next.push_back(whole);
            } else if (!_inverse) {
                out.push_back(std::move(part));
            }
        }
        uncovered.swap(next);
    }
    if (_inverse) out.insert(out.end(), uncovered.begin(), uncovered.end());
}

void Weld(std::vector<Polygon>& polygons) {
    constexpr float kTolerance = 1e-3f;// pixels
    std::vector<glm::vec3> corners;
    for (const Polygon& polygon : polygons)
        for (const BatchVertex& v : polygon)
            corners.push_back(v.position);
    std::sort(corners.begin(), corners.end(), [](const glm::vec3& a, const glm::vec3& b) {
        return a.x != b.x ? a.x < b.x : a.y < b.y;
    });
    corners.erase(std::unique(corners.begin(), corners.end()), corners.end());

    std::vector<std::pair<float, glm::vec3>> between;
    for (Polygon& polygon : polygons) {
        Polygon welded;
        for (size_t i = 0; i < polygon.size(); ++i) {
            const BatchVertex& a = polygon[i];
            const BatchVertex& b = polygon[(i + 1) % polygon.size()];
            welded.push_back(a);
            const glm::vec2 from = a.position;
            const glm::vec2 edge = glm::vec2(b.position) - from;
            const float length = glm::length(edge);
            if (length <= 2.0f * kTolerance) continue;

            between.clear();
            const auto [low, high] = std::minmax(a.position.x, b.position.x);
            auto it =
                std::lower_bound(corners.begin(), corners.end(), low - kTolerance, [](const glm::vec3& c, float x) {
                    return c.x < x;
                });
            for (; it != corners.end() && it->x <= high + kTolerance; ++it) {
                const glm::vec2 offset = glm::vec2(*it) - from;
                const float along = glm::dot(offset, edge) / length;
                if (along <= kTolerance || along >= length - kTolerance) continue;
                if (std::abs(Cross(edge, offset)) > kTolerance * length) continue;
                between.emplace_back(along / length, *it);
            }
            std::sort(between.begin(), between.end(), [](const auto& l, const auto& r) { return l.first < r.first; });
            for (const auto& [t, position] : between) {
                BatchVertex v = Mix(a, b, t);
                v.position = position;
                welded.push_back(v);
            }
        }
        polygon = std::move(welded);
    }
}

void Triangulate(const Polygon& polygon, std::vector<BatchVertex>& vertices, std::vector<uint32_t>& indices) {
    const auto first = static_cast<uint32_t>(vertices.size());
    const auto count = static_cast<uint32_t>(polygon.size());
    vertices.insert(vertices.end(), polygon.begin(), polygon.end());
    if (count == 3) {
        indices.insert(indices.end(), { first, first + 1, first + 2 });
        return;
    }
    BatchVertex middle = polygon[0];
    for (uint32_t i = 1; i < count; ++i)
        middle = Mix(middle, polygon[i], 1.0f / static_cast<float>(i + 1));// running mean
    vertices.push_back(middle);
    for (uint32_t i = 0; i < count; ++i)
        indices.insert(indices.end(), { first + i, first + (i + 1) % count, first + count });
}
