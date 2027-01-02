#include "stage_drawable.hpp"
#include "Atmospheric/console_subsystem.hpp"
#include "Atmospheric/graphics_subsystem.hpp"
#include "Atmospheric/renderer.hpp"
#include <bit>

// To the premultiplied colour the blend modes expect.
static glm::vec4 UnpackColor(uint32_t c) {
    const float alpha = static_cast<float>(c >> 24u) / 255.0f;
    const auto rgb = glm::vec3(c & 0xffu, (c >> 8u) & 0xffu, (c >> 16u) & 0xffu) / 255.0f;
    return glm::vec4(rgb * alpha, alpha);
}

void StageDrawable::OnAttach() {
    GraphicsSubsystem::Get()->RegisterCanvasDrawable(this);
}

void StageDrawable::OnDetach() {
    if (GraphicsSubsystem::Get()) GraphicsSubsystem::Get()->UnregisterCanvasDrawable(this);
}

uint32_t* StageDrawable::Reserve(size_t words) {
    _listSize = 0;// the old list is being overwritten
    if (_list.size() < words) _list.resize(words);
    return _list.data();
}

void StageDrawable::Commit(size_t words) {
    _listSize = std::min(words, _list.size());
}

void StageDrawable::DrawNow() {
    GraphicsSubsystem::Get()->renderer->DrawCanvas([this](BatchRenderer2D* renderer) { Draw(renderer); });
    _listSize = 0;
}

uint32_t StageDrawable::CreateGeometry() {
    _geometries[_nextGeometry] = {};
    return _nextGeometry++;
}

void StageDrawable::SetGeometry(uint32_t id, StageGeometry geometry) {
    auto it = _geometries.find(id);
    if (it != _geometries.end()) it->second = std::move(geometry);
}

void StageDrawable::DestroyGeometry(uint32_t id) {
    _geometries.erase(id);
}

void StageDrawable::Flush(BatchRenderer2D* renderer) {
    if (_indices.empty()) return;
    renderer->SetBlendMode(_blend);
    renderer->DrawGeometry(_vertices, _indices, _texture, glm::mat4(1.0f));
    _vertices.clear();
    _indices.clear();
}

void StageDrawable::UseState(BatchRenderer2D* renderer, uint32_t texture, BlendMode blend) {
    if (texture == _texture && blend == _blend) return;
    Flush(renderer);
    _texture = texture;
    _blend = blend;
}

// Queues polygons that lie under the current masks.
void StageDrawable::AppendMasked(std::vector<Polygon> polygons) {
    for (const Clip& clip : _clips) {
        std::vector<Polygon> kept;
        for (Polygon& polygon : polygons)
            clip.Apply(std::move(polygon), kept);
        polygons.swap(kept);
    }
    Weld(polygons);
    for (const Polygon& polygon : polygons)
        Triangulate(polygon, _vertices, _indices);
}

void StageDrawable::Draw(BatchRenderer2D* renderer) {
    const uint32_t* word = _list.data();
    const uint32_t* end = word + _listSize;
    auto readFloat = [&word] { return std::bit_cast<float>(*word++); };
    auto readPoint = [&readFloat] {
        const float x = readFloat();
        return glm::vec2(x, readFloat());
    };

    _clips.clear();
    _targets.clear();
    while (word < end) {
        switch (static_cast<Op>(*word++)) {
        case Op::Quad: {
            const uint32_t texture = *word++;
            UseState(renderer, texture, static_cast<BlendMode>(*word++));
            const glm::vec4 color = UnpackColor(*word++);
            BatchVertex corners[4];
            for (BatchVertex& v : corners) {
                v.position = glm::vec3(readPoint(), 0.0f);
                v.color = color;
                v.entityID = 0.0f;
            }
            for (BatchVertex& v : corners)
                v.uv = readPoint();
            if (_clips.empty()) {
                const auto first = static_cast<uint32_t>(_vertices.size());
                _vertices.insert(_vertices.end(), corners, corners + 4);
                _indices.insert(_indices.end(), { first, first + 1, first + 2, first, first + 2, first + 3 });
            } else {
                AppendMasked({ Polygon(corners, corners + 4) });
            }
            break;
        }
        case Op::Geometry: {
            auto it = _geometries.find(*word++);
            const uint32_t firstIndex = *word++;
            const uint32_t indexCount = *word++;
            const uint32_t texture = *word++;
            UseState(renderer, texture, static_cast<BlendMode>(*word++));
            const glm::vec4 color = UnpackColor(*word++);
            const glm::vec2 xAxis = readPoint();
            const glm::vec2 yAxis = readPoint();
            const glm::vec2 origin = readPoint();
            if (it == _geometries.end()) break;
            const StageGeometry& g = it->second;
            if (static_cast<size_t>(firstIndex) + indexCount > g.indices.size()) break;

            auto vertexAt = [&](uint32_t i) {
                BatchVertex v;
                const glm::vec2 p = g.positions[i];
                v.position = glm::vec3(xAxis * p.x + yAxis * p.y + origin, 0.0f);
                v.color = color;
                v.uv = g.uvs[i];
                v.entityID = 0.0f;
                return v;
            };
            const uint32_t* indices = g.indices.data() + firstIndex;
            if (!_clips.empty()) {
                std::vector<Polygon> triangles;
                for (uint32_t i = 0; i + 2 < indexCount; i += 3)
                    triangles.push_back({ vertexAt(indices[i]), vertexAt(indices[i + 1]), vertexAt(indices[i + 2]) });
                AppendMasked(std::move(triangles));
                break;
            }
            // Copy the range of vertices this part uses, not the whole geometry.
            uint32_t low = UINT32_MAX;
            uint32_t high = 0;
            for (uint32_t i = 0; i < indexCount; ++i) {
                low = std::min(low, indices[i]);
                high = std::max(high, indices[i]);
            }
            const auto first = static_cast<uint32_t>(_vertices.size());
            for (uint32_t i = low; i <= high && indexCount > 0; ++i)
                _vertices.push_back(vertexAt(i));
            for (uint32_t i = 0; i < indexCount; ++i)
                _indices.push_back(first + indices[i] - low);
            break;
        }
        case Op::ClipPush: {
            Clip& clip = _clips.emplace_back(*word++ != 0);
            const uint32_t pieces = *word++;
            for (uint32_t i = 0; i < pieces; ++i) {
                std::vector<glm::vec2> points(*word++);
                for (glm::vec2& p : points)
                    p = readPoint();
                clip.AddPiece(std::move(points));
            }
            break;
        }
        case Op::ClipPop:
            if (!_clips.empty()) _clips.pop_back();
            break;
        case Op::TargetPush: {
            Flush(renderer);
            Target& next = _targets.emplace_back();
            CanvasTarget& target = next.target;
            target.textureID = *word++;
            target.size.x = static_cast<int>(*word++);
            target.size.y = static_cast<int>(*word++);
            target.clear = *word++ != 0;
            for (int i = 0; i < 4; ++i)
                target.clearColor[i] = readFloat();
            target.origin = readPoint();
            target.extent = readPoint();
            next.clipsOutside.swap(_clips);
            renderer->SetTarget(target);
            break;
        }
        case Op::TargetPop: {
            if (_targets.empty()) break;
            Flush(renderer);
            _clips.swap(_targets.back().clipsOutside);
            _targets.pop_back();
            if (_targets.empty()) {
                renderer->ResetTarget();
            } else {
                CanvasTarget target = _targets.back().target;
                target.clear = false;
                renderer->SetTarget(target);
            }
            break;
        }
        case Op::Copy: {
            Flush(renderer);
            CanvasCopy copy;
            copy.textureID = *word++;
            copy.origin.x = static_cast<int>(*word++);
            copy.origin.y = static_cast<int>(*word++);
            copy.size.x = static_cast<int>(*word++);
            copy.size.y = static_cast<int>(*word++);
            renderer->CopyTarget(copy);
            break;
        }
        case Op::Shader: {
            Flush(renderer);
            CanvasShaderDraw& draw = _shaderDraw;
            draw.shader = *word++;
            renderer->SetBlendMode(static_cast<BlendMode>(*word++));
            draw.flags = *word++;
            draw.depthBias = static_cast<int32_t>(*word++);
            draw.topology = static_cast<PrimitiveTopology>(*word++);
            draw.indexBuffer = *word++;
            draw.wideIndices = *word++ != 0;
            draw.first = *word++;
            draw.count = *word++;
            draw.instances = *word++;
            draw.attributes.resize(*word++);
            for (CanvasAttribute& attribute : draw.attributes) {
                attribute.location = *word++;
                attribute.buffer = *word++;
                attribute.format = static_cast<CanvasAttributeFormat>(*word++);
                attribute.stride = *word++;
                attribute.offset = *word++;
                attribute.perInstance = *word++ != 0;
            }
            const uint32_t words = *word++;
            draw.values.assign(word, word + words);
            word += words;
            renderer->DrawShader(draw);
            break;
        }
        default:
            ENGINE_LOG("Stage: unknown operation in the display list");
            word = end;
            break;
        }
    }
    Flush(renderer);
}
