#include "batch_geometry.hpp"

namespace {
    // Copies triangles into a vertex/index list of their own, sharing vertices
    // as the source does.
    class TriangleCopier {
    public:
        TriangleCopier(const BatchVertex* source, size_t sourceCount)
          : _source(source), _slot(sourceCount, 0), _list(sourceCount, 0) {
        }

        // Starts a new list: nothing copied so far is shared with it.
        void Restart() {
            _current++;
        }

        void Add(const uint32_t* triangle, std::vector<BatchVertex>& vertices, std::vector<uint32_t>& indices) {
            for (int k = 0; k < 3; ++k) {
                const uint32_t from = triangle[k];
                if (_list[from] != _current) {
                    _list[from] = _current;
                    _slot[from] = static_cast<uint32_t>(vertices.size());
                    vertices.push_back(_source[from]);
                }
                indices.push_back(_slot[from]);
            }
        }

    private:
        const BatchVertex* _source;
        std::vector<uint32_t> _slot;// source vertex → its place in the current list
        std::vector<uint32_t> _list;// source vertex → the list _slot is about
        uint32_t _current = 1;
    };
}// namespace

void AppendDrawCommands(
    const BatchVertex* vertices,
    uint32_t vertexCount,
    const uint32_t* indices,
    uint32_t indexCount,
    const uint32_t* textureSlots,
    uint32_t textureSlotCount,
    BlendMode blendMode,
    std::vector<BatchDrawCommand>& out
) {
    TriangleCopier copier(vertices, vertexCount);
    BatchDrawCommand* command = nullptr;

    for (uint32_t i = 0; i + 2 < indexCount; i += 3) {
        const auto slot = static_cast<uint32_t>(vertices[indices[i]].texIndex);
        const uint32_t textureID = (slot == 0 || slot >= textureSlotCount) ? 0u : textureSlots[slot];

        if (!command || command->textureID != textureID) {
            command = &out.emplace_back();
            command->textureID = textureID;
            command->blendMode = blendMode;
            copier.Restart();
        }
        copier.Add(&indices[i], command->vertices, command->indices);
    }
}

void SplitGeometry(
    const std::vector<BatchVertex>& vertices,
    const std::vector<uint32_t>& indices,
    uint32_t maxVertices,
    uint32_t maxIndices,
    const std::function<void(const std::vector<BatchVertex>&, const std::vector<uint32_t>&)>& emit
) {
    TriangleCopier copier(vertices.data(), vertices.size());
    std::vector<BatchVertex> pieceVertices;
    std::vector<uint32_t> pieceIndices;

    for (size_t i = 0; i + 2 < indices.size(); i += 3) {
        // A triangle adds at most three vertices.
        if (pieceVertices.size() + 3 > maxVertices || pieceIndices.size() + 3 > maxIndices) {
            emit(pieceVertices, pieceIndices);
            pieceVertices.clear();
            pieceIndices.clear();
            copier.Restart();
        }
        copier.Add(&indices[i], pieceVertices, pieceIndices);
    }
    if (!pieceIndices.empty()) emit(pieceVertices, pieceIndices);
}
