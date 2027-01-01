#pragma once
#include "Atmospheric/batch_renderer_2d.hpp"
#include <cstdint>
#include <glm/vec2.hpp>
#include <vector>

using Polygon = std::vector<BatchVertex>;// convex

// A mask of the 2D stage: the area covered by a set of convex pieces, which may
// overlap, or everything but that area.
//
// It cuts the triangles themselves before they reach the GPU, so masks need no
// stencil buffer, no extra draw calls and nothing from the graphics backends.
class Clip {
public:
    explicit Clip(bool inverse = false) : _inverse(inverse) {
    }

    // The corners of a convex polygon, in order, either winding.
    void AddPiece(std::vector<glm::vec2> corners);

    // Appends the visible part of `polygon` to `out`, in convex parts that do not
    // overlap. Colours and texture coordinates follow the cuts.
    void Apply(Polygon polygon, std::vector<Polygon>& out) const;

private:
    struct Piece {
        std::vector<glm::vec2> corners;// counter-clockwise in a y-up world
        glm::vec2 min;
        glm::vec2 max;
    };

    std::vector<Piece> _pieces;
    bool _inverse;
};

// Gives neighbouring polygons the same corners along the edges they share. Where
// a cut ends in the middle of a neighbour's edge, rounding would otherwise leave
// pinholes between the two.
void Weld(std::vector<Polygon>& polygons);

// Appends the triangles of a welded polygon: a fan around its middle, so that no
// triangle runs past a corner that lies on a straight edge.
void Triangulate(const Polygon& polygon, std::vector<BatchVertex>& vertices, std::vector<uint32_t>& indices);
