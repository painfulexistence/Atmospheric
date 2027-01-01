#pragma once

#include "batch_renderer_2d.hpp"
#include <cstdint>
#include <functional>
#include <vector>

// The part of BatchRenderer2D that only moves geometry around. It touches no
// graphics API, so the tests build it without the graphics stack.

// Turns staged geometry into draw commands, in the order it was drawn: a new
// command starts wherever the texture changes, so what was drawn later still
// lands on top. `textureSlots[i]` is the texture that `texIndex == i` stands
// for; slot 0 is the solid-color one and becomes textureID 0.
void AppendDrawCommands(
    const BatchVertex* vertices,
    uint32_t vertexCount,
    const uint32_t* indices,
    uint32_t indexCount,
    const uint32_t* textureSlots,
    uint32_t textureSlotCount,
    BlendMode blendMode,
    std::vector<BatchDrawCommand>& out
);

// Cuts a triangle list into pieces of at most maxVertices / maxIndices, in
// order, and hands each one to `emit`.
void SplitGeometry(
    const std::vector<BatchVertex>& vertices,
    const std::vector<uint32_t>& indices,
    uint32_t maxVertices,
    uint32_t maxIndices,
    const std::function<void(const std::vector<BatchVertex>&, const std::vector<uint32_t>&)>& emit
);
