#include "transforms.hpp"
#include <cstring>
#include <glm/gtc/quaternion.hpp>
#include <stdexcept>

Transforms& Transforms::Get() {
    static auto* transforms = new Transforms();
    return *transforms;
}

uint32_t Transforms::Add(const glm::vec3& position, const glm::vec3& rotation, const glm::vec3& scale) {
    uint32_t row;
    if (_free.empty()) {
        row = _count++;
        if (row / ROWS >= _chunks.size()) throw std::runtime_error("There are too many GameObjects");
        if (!_chunks[row / ROWS]) _chunks[row / ROWS] = std::make_unique<Chunk>();
    } else {
        row = _free.back();
        _free.pop_back();
    }
    At(row) = { position, rotation, scale };
    Links(row) = {};
    State(row) = 0;
    _chunks[row / ROWS]->isShown[row % ROWS] = 0;
    Mark(row, TURNED | UNSHOWN);
    return row;
}

void Transforms::Remove(uint32_t row) {
    while (Links(row).firstChild != NONE)
        SetParent(Links(row).firstChild, NONE);
    Unlink(row);
    State(row) = 0;
    _free.push_back(row);
}

void Transforms::Unlink(uint32_t row) {
    Family& family = Links(row);
    if (family.parent == NONE) return;
    if (family.next != NONE) Links(family.next).previous = family.previous;
    if (family.previous != NONE) {
        Links(family.previous).next = family.next;
    } else {
        Links(family.parent).firstChild = family.next;
    }
    family.parent = family.next = family.previous = NONE;
}

void Transforms::SetParent(uint32_t row, uint32_t parent) {
    if (Links(row).parent == parent) return;
    Unlink(row);
    if (parent != NONE) {
        Family& family = Links(row);
        family.parent = parent;
        family.next = Links(parent).firstChild;
        if (family.next != NONE) Links(family.next).previous = row;
        Links(parent).firstChild = row;
    }
    Mark(row, STALE);
}

const glm::vec3& Transforms::GetRotation(uint32_t row) {
    Place& place = At(row);
    uint8_t& state = State(row);
    if (state & UNREAD) {
        const glm::mat4& local = _chunks[row / ROWS]->locals[row % ROWS];
        // Only what is left after the scale has been taken out is a rotation.
        glm::mat3 turn;
        for (int axis = 0; axis < 3; ++axis)
            turn[axis] = place.scale[axis] != 0.0f ? glm::vec3(local[axis]) / place.scale[axis] : glm::vec3(0.0f);
        place.rotation = glm::eulerAngles(glm::quat_cast(turn));
        state &= ~UNREAD;
    }
    return place.rotation;
}

void Transforms::SetPosition(uint32_t row, const glm::vec3& value) {
    At(row).position = value;
    Mark(row, MOVED);
}

void Transforms::SetRotation(uint32_t row, const glm::vec3& value) {
    At(row).rotation = value;
    State(row) &= ~UNREAD;
    Mark(row, TURNED);
}

void Transforms::SetScale(uint32_t row, const glm::vec3& value) {
    GetRotation(row);
    At(row).scale = value;
    Mark(row, TURNED);
}

void Transforms::SetActive(uint32_t row, bool value) {
    if (IsActive(row) == value) return;
    State(row) ^= INACTIVE;
    Mark(row, UNSHOWN);
}

// The local matrix from the place.
void Transforms::Compose(Chunk& chunk, uint32_t i) {
    const Place& place = chunk.places[i];
    glm::mat4& local = chunk.locals[i];
    if (chunk.states[i] & TURNED) {
        const glm::mat3 turn = glm::mat3_cast(glm::quat(place.rotation));
        for (int axis = 0; axis < 3; ++axis)
            local[axis] = glm::vec4(turn[axis] * place.scale[axis], 0.0f);
    }
    local[3] = glm::vec4(place.position, 1.0f);
}

const glm::mat4& Transforms::Local(uint32_t row) {
    Chunk& chunk = *_chunks[row / ROWS];
    const uint32_t i = row % ROWS;
    if (chunk.states[i] & (MOVED | TURNED)) {
        Compose(chunk, i);
        chunk.states[i] = (chunk.states[i] & ~(MOVED | TURNED)) | STALE;
    }
    return chunk.locals[i];
}

// Brings the world matrix up to date. That of the parent has to be already.
void Transforms::Resolve(uint32_t row) {
    Chunk& chunk = *_chunks[row / ROWS];
    const uint32_t i = row % ROWS;
    uint8_t& state = chunk.states[i];
    if (!(state & PENDING)) return;
    if (state & (MOVED | TURNED)) Compose(chunk, i);
    state = (state & ~PENDING) | UNSHOWN;

    const Family& family = chunk.links[i];
    chunk.worlds[i] = family.parent == NONE
                          ? chunk.locals[i]
                          : _chunks[family.parent / ROWS]->worlds[family.parent % ROWS] * chunk.locals[i];
    for (uint32_t child = family.firstChild; child != NONE; child = Links(child).next)
        State(child) |= STALE;
}

const glm::mat4& Transforms::World(uint32_t row) {
    if (_hasChanges) {
        const uint32_t parent = GetParent(row);
        if (parent != NONE) World(parent);
        Resolve(row);
    }
    return _chunks[row / ROWS]->worlds[row % ROWS];
}

bool Transforms::HasMoved(uint32_t row) const {
    if (!_hasChanges) return false;
    for (; row != NONE; row = GetParent(row)) {
        if (State(row) & (PENDING | UNSHOWN)) return true;
    }
    return false;
}

void Transforms::SetLocal(uint32_t row, const glm::mat4& value) {
    _chunks[row / ROWS]->locals[row % ROWS] = value;
    Place& place = At(row);
    place.position = glm::vec3(value[3]);
    for (int axis = 0; axis < 3; ++axis)
        place.scale[axis] = glm::length(glm::vec3(value[axis]));
    // A mirrored one is no rotation, whichever axis it is put down to.
    if (glm::determinant(glm::mat3(value)) < 0.0f) place.scale.x = -place.scale.x;
    State(row) &= ~(MOVED | TURNED);
    Mark(row, STALE | UNREAD);
}

void Transforms::SetWorld(uint32_t row, const glm::mat4& value) {
    const uint32_t parent = GetParent(row);
    SetLocal(row, parent == NONE ? value : glm::inverse(World(parent)) * value);
}

void Transforms::Show(uint32_t row) {
    Resolve(row);
    Chunk& chunk = *_chunks[row / ROWS];
    const uint32_t i = row % ROWS;
    if (!(chunk.states[i] & UNSHOWN)) return;
    chunk.states[i] &= ~UNSHOWN;
    chunk.shown[i] = chunk.worlds[i];
    chunk.isShown[i] = !(chunk.states[i] & INACTIVE);
    _published.push_back(row);
    for (uint32_t child = chunk.links[i].firstChild; child != NONE; child = Links(child).next) {
        if (State(child) & (STALE | UNSHOWN)) Show(child);
    }
}

void Transforms::Publish() {
    _published.clear();
    if (!_hasChanges) return;

    // Most rows have not changed: look at eight of them at a time.
    constexpr uint64_t CHANGED = 0x0101010101010101u * (PENDING | UNSHOWN);
    for (uint32_t c = 0; c * ROWS < _count; ++c) {
        const uint8_t* states = _chunks[c]->states.data();
        for (uint32_t i = 0; i < ROWS; i += 8) {
            uint64_t eight;
            std::memcpy(&eight, states + i, sizeof(eight));
            if (!(eight & CHANGED)) continue;
            for (uint32_t row = c * ROWS + i; row < c * ROWS + i + 8; ++row) {
                if (!(State(row) & (PENDING | UNSHOWN))) continue;
                // From the top, if anything above it has moved as well.
                World(row);
                Show(row);
            }
        }
    }
    _hasChanges = 0;
}
