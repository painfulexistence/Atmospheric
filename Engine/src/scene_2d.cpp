#include "scene_2d.hpp"
#include <algorithm>
#include <cmath>
#include <cstring>

using Columns = Scene2DColumns;

// How long a tree that is not drawn is kept, in frames.
static constexpr uint32_t KEPT_FRAMES = 120;

Scene2D::~Scene2D() {
    for (auto& [root, tree] : _trees) {
        if (tree.positionBuffer) _shaders.DestroyBuffer(tree.positionBuffer);
        if (tree.paintBuffer) _shaders.DestroyBuffer(tree.paintBuffer);
        if (tree.indexBuffer) _shaders.DestroyBuffer(tree.indexBuffer);
    }
    while (!_geometries.empty())
        DestroyGeometry(_geometries.begin()->first);
    for (const BatchShader& shader : _batchShaders) {
        if (shader.id) _shaders.DestroyShader(shader.id);
    }
}

void Scene2D::SetColumns(const Scene2DColumns& columns) {
    _columns = columns;
    _children.resize(columns.capacity);
    _treeOf.resize(columns.capacity, NONE);
    _indexOf.resize(columns.capacity, NONE);
    _turns.resize(columns.capacity);
}

// ===== What the scene is made of =====

// Every tree that has `node` in it, or on top, has to be taken apart again.
void Scene2D::MarkStructure(uint32_t node) {
    for (uint32_t root : { node, _treeOf[node] }) {
        auto it = root == NONE ? _trees.end() : _trees.find(root);
        if (it != _trees.end()) it->second.hasNewStructure = true;
    }
}

void Scene2D::SetChildren(uint32_t node, std::span<const uint32_t> children) {
    if (node >= _columns.capacity) return;
    _children[node].assign(children.begin(), children.end());
    MarkStructure(node);
}

void Scene2D::Release(uint32_t node) {
    if (node >= _columns.capacity) return;
    MarkStructure(node);
    _children[node].clear();
    auto it = _trees.find(node);
    if (it == _trees.end()) return;
    Free(it->second, node);
    _trees.erase(it);
}

// Who shows it is only looked up when something is drawn, and once for all changes.
void Scene2D::FrameChanged(uint32_t frame) {
    if (frame >= _changedFrames.size()) _changedFrames.resize(frame + 1);
    _changedFrames[frame] = 1;
    _hasChangedContent = true;
}

void Scene2D::MarkChangedContent() {
    _hasChangedContent = false;
    for (auto& [root, tree] : _trees) {
        if (tree.hasNewStructure) continue;
        for (size_t i = 0; i < tree.layouts.size(); ++i) {
            const Layout& layout = tree.layouts[i];
            if (layout.content == NONE) continue;
            if (layout.isGeometry) {
                const Scene2DGeometry* geometry = GetGeometry(layout.content);
                if (geometry && geometry->version == layout.version) continue;
            } else if (layout.content >= _changedFrames.size() || !_changedFrames[layout.content]) {
                continue;
            }
            tree.isDirty[i] = MOVED | REPAINTED;
            tree.hasDirty = true;
        }
    }
    std::fill(_changedFrames.begin(), _changedFrames.end(), uint8_t(0));
}

void Scene2D::SetGeometry(uint32_t id, Scene2DGeometry geometry) {
    Scene2DGeometry& known = _geometries[id];
    _hasChangedContent = true;
    known.positions = std::move(geometry.positions);
    known.uvs = std::move(geometry.uvs);
    known.indices = std::move(geometry.indices);
    known.parts.clear();
    ++known.version;
}

void Scene2D::SetParts(uint32_t id, std::vector<Scene2DGeometry::Part> parts) {
    auto it = _geometries.find(id);
    if (it == _geometries.end()) return;
    Scene2DGeometry& geometry = it->second;
    std::erase_if(parts, [&](const Scene2DGeometry::Part& part) {
        return part.indexCount == 0 || static_cast<size_t>(part.firstIndex) + part.indexCount > geometry.indices.size();
    });
    for (Scene2DGeometry::Part& part : parts) {
        const auto first = geometry.indices.begin() + part.firstIndex;
        const auto [low, high] = std::minmax_element(first, first + part.indexCount);
        part.firstVertex = *low;
        part.vertexCount = *high - *low + 1;
    }
    geometry.parts = std::move(parts);
    ++geometry.version;
}

void Scene2D::DestroyGeometry(uint32_t id) {
    auto it = _geometries.find(id);
    if (it == _geometries.end()) return;
    if (it->second.positionBuffer) _shaders.DestroyBuffer(it->second.positionBuffer);
    if (it->second.paintBuffer) _shaders.DestroyBuffer(it->second.paintBuffer);
    if (it->second.indexBuffer) _shaders.DestroyBuffer(it->second.indexBuffer);
    _geometries.erase(it);
    _hasChangedContent = true;
}

const Scene2DGeometry* Scene2D::GetGeometry(uint32_t id) const {
    auto it = _geometries.find(id);
    return it == _geometries.end() ? nullptr : &it->second;
}

uint32_t Scene2D::FrameSlot(uint32_t frame) const {
    return _columns.frames[frame * Columns::FRAME_STRIDE + Columns::FRAME_SLOT];
}

uint32_t Scene2D::TextureOf(uint32_t slot) const {
    return slot == NO_SLOT ? 0 : _columns.textures[slot] & ~Columns::IS_NEAREST;
}

// ===== Trees =====

void Scene2D::TakeChanges() {
    const uint32_t count = _columns.changed[0];
    uint32_t lastRoot = NONE;
    Tree* tree = nullptr;
    for (uint32_t i = 1; i <= count; ++i) {
        const uint32_t node = _columns.changed[i];
        _columns.state[node] &= static_cast<uint8_t>(~Columns::IS_QUEUED);
        const uint32_t root = _treeOf[node];
        if (root != lastRoot) {
            lastRoot = root;
            auto it = root == NONE ? _trees.end() : _trees.find(root);
            tree = it == _trees.end() || it->second.hasNewStructure ? nullptr : &it->second;
            if (tree) tree->hasDirty = true;
        }
        if (tree) tree->isDirty[_indexOf[node]] |= MOVED;
    }
    _columns.changed[0] = 0;
}

void Scene2D::Disown(Tree& tree, uint32_t root) {
    for (uint32_t node : tree.nodes) {
        if (_treeOf[node] == root) _treeOf[node] = NONE;
    }
}

void Scene2D::Free(Tree& tree, uint32_t root) {
    Disown(tree, root);
    if (tree.positionBuffer) _shaders.DestroyBuffer(tree.positionBuffer);
    if (tree.paintBuffer) _shaders.DestroyBuffer(tree.paintBuffer);
    if (tree.indexBuffer) _shaders.DestroyBuffer(tree.indexBuffer);
}

void Scene2D::NextFrame() {
    ++_frame;
    std::erase_if(_trees, [&](auto& entry) {
        if (_frame - entry.second.lastFrame <= KEPT_FRAMES) return false;
        Free(entry.second, entry.first);
        return true;
    });
}

// Lists the nodes of a tree in the order they are drawn in.
void Scene2D::Flatten(Tree& tree, uint32_t root) {
    Disown(tree, root);
    tree.nodes.clear();
    tree.parents.clear();
    tree.ends.clear();
    tree.childIndex.clear();
    tree.runs.assign(1, {});
    tree.isOwner = true;

    auto add = [&](uint32_t node, uint32_t parent, uint32_t childIndex) {
        const uint32_t owner = _treeOf[node];
        // Part of another scene as well, which is then the one that keeps it.
        if (owner != NONE && owner != root) tree.isOwner = false;
        tree.nodes.push_back(node);
        tree.parents.push_back(parent);
        tree.ends.push_back(0);
        tree.childIndex.push_back(childIndex);
    };
    // The nodes whose children are being added, and how far that has come.
    struct Level {
        uint32_t index;
        uint32_t next;
    };
    std::vector<Level> levels;
    const std::vector<uint32_t>& top = _children[root];
    for (uint32_t k = 0; k < top.size(); ++k) {
        if (BitsOf(top[k]) & Columns::IS_GROUP) {
            tree.runs.back().endNode = static_cast<uint32_t>(tree.nodes.size());
            tree.runs.push_back({ .firstNode = static_cast<uint32_t>(tree.nodes.size()) });
            continue;
        }
        levels.push_back({ static_cast<uint32_t>(tree.nodes.size()), 0 });
        add(top[k], NONE, k);
        while (!levels.empty()) {
            Level& level = levels.back();
            const std::vector<uint32_t>& children = _children[tree.nodes[level.index]];
            if (level.next == children.size()) {
                tree.ends[level.index] = static_cast<uint32_t>(tree.nodes.size());
                levels.pop_back();
                continue;
            }
            const uint32_t childIndex = level.next++;
            const uint32_t child = children[childIndex];
            const uint32_t parent = level.index;
            if (_children[child].empty()) {
                add(child, parent, childIndex);
                tree.ends.back() = static_cast<uint32_t>(tree.nodes.size());
            } else {
                levels.push_back({ static_cast<uint32_t>(tree.nodes.size()), 0 });
                add(child, parent, childIndex);
            }
        }
    }
    const size_t count = tree.nodes.size();
    tree.runs.back().endNode = static_cast<uint32_t>(count);
    if (tree.isOwner) {
        for (uint32_t i = 0; i < count; ++i) {
            _treeOf[tree.nodes[i]] = root;
            _indexOf[tree.nodes[i]] = i;
        }
    }
    tree.placed.resize(count);
    tree.layouts.assign(count, {});
    tree.isDirty.assign(count, 1);
    tree.rewrites.assign(count, 0);
    tree.hasNewStructure = false;
    tree.hasDirty = true;
    tree.needsBuild = true;
}

static uint32_t MultiplyTints(uint32_t a, uint32_t b) {
    if (a == 0xffffff) return b;
    if (b == 0xffffff) return a;
    uint32_t result = 0;
    for (uint32_t shift = 0; shift < 24; shift += 8)
        result |= ((((a >> shift) & 255u) * ((b >> shift) & 255u) + 127u) / 255u) << shift;
    return result;
}

// What of its vertices to write again. Says so when the tree has to be built again.
uint8_t Scene2D::PlaceOne(Tree& tree, uint32_t i) {
    const uint32_t node = tree.nodes[i];
    const double* place = _columns.place + static_cast<size_t>(node) * Columns::PLACE_STRIDE;
    const uint32_t* look = _columns.look + static_cast<size_t>(node) * Columns::LOOK_STRIDE;
    const uint32_t bits = look[Columns::BITS];
    const double rotation = place[Columns::ROTATION];
    const double scaleX = place[Columns::SCALE_X];
    const double scaleY = place[Columns::SCALE_Y];
    double x = place[Columns::X];
    double y = place[Columns::Y];
    double pivotX = place[Columns::PIVOT_X];
    double pivotY = place[Columns::PIVOT_Y];

    Turn& turn = _turns[node];
    if (turn.rotation != rotation) turn = { rotation, std::cos(rotation), std::sin(rotation) };
    double a = turn.cos * scaleX;
    double b = turn.sin * scaleX;
    double c = -turn.sin * scaleY;
    double d = turn.cos * scaleY;
    if (bits & Columns::HAS_EXTRA) {
        const double* extra = _columns.extra + static_cast<size_t>(node) * Columns::EXTRA_STRIDE;
        const double skewX = extra[Columns::SKEW_X];
        const double skewY = extra[Columns::SKEW_Y];
        if (skewX != 0.0 || skewY != 0.0) {
            a = std::cos(rotation + skewY) * scaleX;
            b = std::sin(rotation + skewY) * scaleX;
            c = -std::sin(rotation - skewX) * scaleY;
            d = std::cos(rotation - skewX) * scaleY;
        }
        x += extra[Columns::ORIGIN_X];
        y += extra[Columns::ORIGIN_Y];
        pivotX += extra[Columns::ORIGIN_X];
        pivotY += extra[Columns::ORIGIN_Y];
    }
    const double tx = x - (pivotX * a + pivotY * c);
    const double ty = y - (pivotX * b + pivotY * d);

    Placed& placed = tree.placed[i];
    auto alpha = static_cast<float>(place[Columns::ALPHA]);
    const uint32_t ownBlend = bits >> Columns::BLEND_SHIFT & 255u;
    uint32_t tint = look[Columns::TINT];
    const bool rounds = (bits & Columns::ROUNDS_PIXELS) != 0;
    uint8_t blend = tree.blend;
    bool isShown = !(bits & Columns::IS_HIDDEN) && alpha > 0.0f;
    const uint32_t parent = tree.parents[i];
    if (parent == NONE) {
        placed.a = a;
        placed.b = b;
        placed.c = c;
        placed.d = d;
        placed.tx = tx;
        placed.ty = ty;
    } else {
        const Placed& above = tree.placed[parent];
        placed.a = above.a * a + above.c * b;
        placed.b = above.b * a + above.d * b;
        placed.c = above.a * c + above.c * d;
        placed.d = above.b * c + above.d * d;
        placed.tx = above.a * tx + above.c * ty + above.tx;
        placed.ty = above.b * tx + above.d * ty + above.ty;
        isShown = isShown && above.isShown;
        alpha *= above.alpha;
        tint = MultiplyTints(tint, above.tint);
        blend = above.blend;
    }
    if (ownBlend != Columns::BLEND_INHERITED) blend = static_cast<uint8_t>(ownBlend);
    if (isShown != placed.isShown || (isShown && blend != placed.blend)) tree.needsBuild = true;
    const bool isRepainted = tint != placed.tint || alpha != placed.alpha || rounds != placed.roundsPixels;
    placed.isShown = isShown;
    placed.blend = blend;
    placed.tint = tint;
    placed.alpha = alpha;
    placed.roundsPixels = rounds;
    return isRepainted ? MOVED | REPAINTED : MOVED;
}

// Whether node `i` still shows what the tree was built with; the same as PlaceOne.
uint8_t Scene2D::CheckContent(Tree& tree, uint32_t i) {
    const uint32_t* look = _columns.look + static_cast<size_t>(tree.nodes[i]) * Columns::LOOK_STRIDE;
    const uint32_t bits = look[Columns::BITS];
    Layout& layout = tree.layouts[i];
    if (bits & Columns::IS_STALE) {
        uint32_t depth = 0;
        for (uint32_t at = i; at != NONE; at = tree.parents[at])
            ++depth;
        const size_t first = tree.missing.size();
        tree.missing.resize(first + 1 + depth);
        tree.missing[first] = depth;
        for (uint32_t at = i; at != NONE; at = tree.parents[at])
            tree.missing[first + depth--] = tree.childIndex[at];
        return 0;
    }
    if (tree.needsBuild) return 0;
    if (bits & Columns::SHOWS_FRAME) {
        const uint32_t frame = look[Columns::FRAME];
        if (layout.firstVertex == NONE || layout.isGeometry) {
            tree.needsBuild = true;
            return 0;
        }
        // Another picture is only another set of coordinates, as long as its texture is
        // one of those the batch is drawn with.
        const Batch& batch = tree.batches[layout.batch];
        const uint32_t slot = FrameSlot(frame);
        const auto end = batch.slots.begin() + batch.textureCount;
        const auto known = std::find(batch.slots.begin(), end, slot);
        if (known == end) {
            tree.needsBuild = true;
            return 0;
        }
        const auto texture = static_cast<uint32_t>(known - batch.slots.begin());
        const bool isOther = layout.content != frame || layout.texture != texture;
        layout.content = frame;
        layout.texture = texture;
        return isOther ? REPAINTED : 0;
    }
    if (bits & Columns::SHOWS_GEOMETRY) {
        const uint32_t id = look[Columns::GEOMETRY];
        const Scene2DGeometry* geometry = GetGeometry(id);
        if (!layout.isGeometry || layout.content != id || !geometry || geometry->version != layout.version)
            tree.needsBuild = true;
        return 0;
    }
    if (layout.firstVertex != NONE) tree.needsBuild = true;
    return 0;
}

// Runs `visit(i)` for the entries that are set; most of them rarely are.
template<typename Visit> static void ForEachSet(const std::vector<uint8_t>& flags, Visit&& visit) {
    const size_t count = flags.size();
    size_t i = 0;
    while (i < count) {
        uint64_t eight = 0;
        if (i + 8 <= count) {
            std::memcpy(&eight, flags.data() + i, 8);
            if (eight == 0) {
                i += 8;
                continue;
            }
        }
        i = flags[i] ? visit(static_cast<uint32_t>(i)) : i + 1;
    }
}

void Scene2D::Place(Tree& tree) {
    tree.hasDirty = false;
    ForEachSet(tree.isDirty, [&](uint32_t i) {
        const uint32_t end = tree.ends[i];
        for (uint32_t k = i; k < end; ++k) {
            uint8_t what = PlaceOne(tree, k) | (tree.isDirty[k] & REPAINTED);
            if (tree.placed[k].isShown) what |= CheckContent(tree, k);
            tree.isDirty[k] = 0;
            tree.rewrites[k] |= what;
        }
        return end;
    });
    tree.hasRewrites = true;
}

// The place of a texture in the last batch of a run, or in a new one when that is full
// or blends in another way.
uint8_t Scene2D::TextureIn(Tree& tree, Run& run, uint8_t blend, uint32_t slot, uint32_t& batchIndex) {
    const bool hasBatch = tree.batches.size() > run.firstBatch;
    Batch* batch = hasBatch ? &tree.batches.back() : nullptr;
    auto fits = [&] {
        if (!batch || batch->blend != blend || batch->largeNode != NONE) return NONE;
        if (slot == NO_SLOT) return static_cast<uint32_t>(NO_TEXTURE);
        for (uint32_t k = 0; k < batch->textureCount; ++k) {
            if (batch->slots[k] == slot) return k;
        }
        if (batch->textureCount == MAX_TEXTURES) return NONE;
        batch->slots[batch->textureCount] = slot;
        return batch->textureCount++;
    };
    uint32_t place = fits();
    if (place == NONE) {
        batch = &tree.batches.emplace_back();
        batch->firstIndex = static_cast<uint32_t>(tree.indices.size());
        batch->blend = blend;
        place = fits();
    }
    batchIndex = static_cast<uint32_t>(tree.batches.size()) - 1;
    return static_cast<uint8_t>(place);
}

void Scene2D::Build(Tree& tree) {
    tree.batches.clear();
    tree.indices.clear();
    tree.partTextures.clear();
    uint32_t vertexCount = 0;
    for (Run& run : tree.runs) {
        run.firstBatch = static_cast<uint32_t>(tree.batches.size());
        for (uint32_t i = run.firstNode; i < run.endNode; ++i) {
            Layout& layout = tree.layouts[i];
            layout.firstVertex = NONE;
            const Placed& placed = tree.placed[i];
            if (!placed.isShown) continue;
            const uint32_t* look = _columns.look + static_cast<size_t>(tree.nodes[i]) * Columns::LOOK_STRIDE;
            if (look[Columns::BITS] & Columns::SHOWS_FRAME) {
                layout.isGeometry = false;
                layout.content = look[Columns::FRAME];
                layout.texture = TextureIn(tree, run, placed.blend, FrameSlot(layout.content), layout.batch);
                layout.firstVertex = vertexCount;
                for (uint32_t corner : { 0u, 1u, 2u, 0u, 2u, 3u })
                    tree.indices.push_back(vertexCount + corner);
                tree.batches[layout.batch].indexCount += 6;
                vertexCount += 4;
                continue;
            }
            if (!(look[Columns::BITS] & Columns::SHOWS_GEOMETRY)) continue;
            const Scene2DGeometry* geometry = GetGeometry(look[Columns::GEOMETRY]);
            if (!geometry) continue;
            layout.isGeometry = true;
            layout.content = look[Columns::GEOMETRY];
            layout.version = geometry->version;
            layout.texture = static_cast<uint32_t>(tree.partTextures.size());
            layout.firstVertex = vertexCount;
            for (uint32_t k = 0; k < geometry->parts.size(); ++k) {
                const Scene2DGeometry::Part& part = geometry->parts[k];
                if (part.vertexCount >= LARGE_PART) {
                    Batch& batch = tree.batches.emplace_back();
                    batch.blend = placed.blend;
                    batch.largeNode = i;
                    batch.largePart = k;
                    batch.firstIndex = part.firstIndex;
                    batch.indexCount = part.indexCount;
                    if (part.slot != NO_SLOT) batch.slots[batch.textureCount++] = part.slot;
                    tree.partTextures.push_back(0);
                    continue;
                }
                uint32_t batch = 0;
                tree.partTextures.push_back(TextureIn(tree, run, placed.blend, part.slot, batch));
                for (uint32_t n = 0; n < part.indexCount; ++n)
                    tree.indices.push_back(vertexCount + geometry->indices[part.firstIndex + n] - part.firstVertex);
                tree.batches[batch].indexCount += part.indexCount;
                vertexCount += part.vertexCount;
            }
        }
        run.endBatch = static_cast<uint32_t>(tree.batches.size());
    }
    tree.positions.resize(vertexCount);
    tree.paints.resize(vertexCount);
    std::fill(tree.rewrites.begin(), tree.rewrites.end(), MOVED | REPAINTED);

    tree.slots.clear();
    for (const Batch& batch : tree.batches)
        tree.slots.insert(tree.slots.end(), batch.slots.begin(), batch.slots.begin() + batch.textureCount);
    std::sort(tree.slots.begin(), tree.slots.end());
    tree.slots.erase(std::unique(tree.slots.begin(), tree.slots.end()), tree.slots.end());

    tree.needsBuild = false;
    tree.hasNewIndices = true;
    tree.hasRewrites = true;
}

// 0xAABBGGRR, not multiplied.
static uint32_t PackColor(uint32_t tint, float alpha) {
    const auto a = static_cast<uint32_t>(std::min(alpha, 1.0f) * 255.0f);
    return a << 24u | (tint & 0xffu) << 16u | (tint & 0xff00u) | (tint >> 16u & 0xffu);
}

uint32_t Scene2D::ColorOf(const Placed& placed, const Scene2DGeometry::Part& part) {
    return PackColor(MultiplyTints(part.tint, placed.tint), part.alpha * placed.alpha);
}

// Neighbours are sent together, and so is what lies close.
void Scene2D::Extend(Ranges& ranges, uint32_t first, uint32_t count) {
    constexpr uint32_t GAP = 256;
    if (ranges.empty() || first < ranges.back().first || first > ranges.back().second + GAP)
        ranges.emplace_back(first, first);
    ranges.back().second = std::max(ranges.back().second, first + count);
}

void Scene2D::Write(Tree& tree, uint32_t i, uint8_t what) {
    const Layout& layout = tree.layouts[i];
    if (layout.firstVertex == NONE) return;
    const Placed& placed = tree.placed[i];
    const auto rounds = static_cast<uint8_t>(placed.roundsPixels);
    glm::vec2* out = tree.positions.data() + layout.firstVertex;
    Paint* paint = tree.paints.data() + layout.firstVertex;
    uint32_t count = 0;

    if (!layout.isGeometry) {
        const uint32_t node = tree.nodes[i];
        const auto* frame = reinterpret_cast<const float*>(_columns.frames)
                            + static_cast<size_t>(layout.content) * Columns::FRAME_STRIDE;
        double x0 = frame[Columns::FRAME_BOX];
        double y0 = frame[Columns::FRAME_BOX + 1];
        double x1 = frame[Columns::FRAME_BOX + 2];
        double y1 = frame[Columns::FRAME_BOX + 3];
        if (BitsOf(node) & Columns::HAS_EXTRA) {
            const double* extra = _columns.extra + static_cast<size_t>(node) * Columns::EXTRA_STRIDE;
            const double left = extra[Columns::ANCHOR_X] * frame[Columns::FRAME_SIZE];
            const double top = extra[Columns::ANCHOR_Y] * frame[Columns::FRAME_SIZE + 1];
            x0 -= left;
            x1 -= left;
            y0 -= top;
            y1 -= top;
        }
        const double left = placed.a * x0 + placed.tx;
        const double right = placed.a * x1 + placed.tx;
        const double leftY = placed.b * x0 + placed.ty;
        const double rightY = placed.b * x1 + placed.ty;
        const double topX = placed.c * y0;
        const double topY = placed.d * y0;
        const double bottomX = placed.c * y1;
        const double bottomY = placed.d * y1;
        out[0] = { left + topX, leftY + topY };
        out[1] = { right + topX, rightY + topY };
        out[2] = { right + bottomX, rightY + bottomY };
        out[3] = { left + bottomX, leftY + bottomY };
        count = 4;
        if (what & REPAINTED) {
            const float* uv = frame + Columns::FRAME_UVS;
            const uint32_t color = PackColor(placed.tint, placed.alpha);
            const auto texture = static_cast<uint8_t>(layout.texture);
            for (uint32_t k = 0; k < 4; ++k)
                paint[k] = { { uv[k * 2], uv[k * 2 + 1] }, color, texture, rounds, 0 };
        }
    } else {
        const Scene2DGeometry* geometry = GetGeometry(layout.content);
        if (!geometry) return;
        uint32_t texture = layout.texture;
        for (const Scene2DGeometry::Part& part : geometry->parts) {
            const uint8_t place = tree.partTextures[texture++];
            if (part.vertexCount >= LARGE_PART) continue;
            const uint32_t end = part.firstVertex + part.vertexCount;
            for (uint32_t k = part.firstVertex; k < end; ++k) {
                const glm::dvec2 p = geometry->positions[k];
                *out++ = { placed.a * p.x + placed.c * p.y + placed.tx, placed.b * p.x + placed.d * p.y + placed.ty };
            }
            count += part.vertexCount;
            if (!(what & REPAINTED)) continue;
            const uint32_t color = ColorOf(placed, part);
            for (uint32_t k = part.firstVertex; k < end; ++k)
                *paint++ = { geometry->uvs[k], color, place, rounds, 0 };
        }
    }
    if (count == 0) return;
    Extend(tree.movedRanges, layout.firstVertex, count);
    if (what & REPAINTED) Extend(tree.paintedRanges, layout.firstVertex, count);
}

Scene2D::Prepared Scene2D::Prepare(uint32_t root, BlendMode blend) {
    TakeChanges();
    if (_hasChangedContent) MarkChangedContent();
    Tree& tree = _trees[root];
    tree.lastFrame = _frame;
    tree.missing.clear();
    if (tree.blend != static_cast<uint8_t>(blend)) {
        tree.blend = static_cast<uint8_t>(blend);
        std::fill(tree.isDirty.begin(), tree.isDirty.end(), uint8_t(1));
        tree.hasDirty = true;
    }
    if (tree.hasNewStructure || !tree.isOwner) Flatten(tree, root);
    if (tree.hasDirty) Place(tree);
    if (!tree.missing.empty()) {
        // These come back as changed; the ones of a tree that is not told come back anyway.
        return { tree.missing, {} };
    }
    if (tree.needsBuild) Build(tree);
    if (tree.hasRewrites) {
        tree.hasRewrites = false;
        ForEachSet(tree.rewrites, [&](uint32_t i) {
            Write(tree, i, tree.rewrites[i]);
            tree.rewrites[i] = 0;
            return i + 1;
        });
    }
    return { {}, tree.slots };
}
