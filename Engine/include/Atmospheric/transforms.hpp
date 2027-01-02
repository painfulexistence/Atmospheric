#pragma once
#include <array>
#include <cstdint>
#include <glm/glm.hpp>
#include <memory>
#include <vector>

// Where everything in the scene is. Each GameObject has a row here: position, rotation
// and scale, and the matrices that follow from them, side by side with those of the
// other objects.
//
// Setting a position only notes that the row has changed. Matrices are worked out when
// somebody asks for one, or for all changed rows at once in Publish(), which costs next
// to nothing when nothing has moved.
//
// World() is for the game and always up to date; Shown() is for the renderer and only
// changes in Publish(), so the two never touch the same numbers.
class Transforms {
public:
    static constexpr uint32_t NONE = 0xffffffff;

    // The one of the application. It is never destroyed: objects may outlive anything.
    static Transforms& Get();

    uint32_t Add(const glm::vec3& position, const glm::vec3& rotation, const glm::vec3& scale);
    void Remove(uint32_t row);

    uint32_t GetParent(uint32_t row) const {
        return Links(row).parent;
    }
    // It keeps its place in the parent, and so moves in the world.
    void SetParent(uint32_t row, uint32_t parent);

    const glm::vec3& GetPosition(uint32_t row) const {
        return At(row).position;
    }
    const glm::vec3& GetRotation(uint32_t row);// radians
    const glm::vec3& GetScale(uint32_t row) const {
        return At(row).scale;
    }
    void SetPosition(uint32_t row, const glm::vec3& value);
    void SetRotation(uint32_t row, const glm::vec3& value);
    void SetScale(uint32_t row, const glm::vec3& value);

    const glm::mat4& Local(uint32_t row);
    const glm::mat4& World(uint32_t row);
    void SetLocal(uint32_t row, const glm::mat4& value);
    void SetWorld(uint32_t row, const glm::mat4& value);

    bool IsActive(uint32_t row) const {
        return !(State(row) & INACTIVE);
    }
    void SetActive(uint32_t row, bool value);

    // Whether its place in the world is another than at the last Publish().
    bool HasMoved(uint32_t row) const;

    // Hands what has changed over to the renderer.
    void Publish();
    // The rows that the last Publish() changed.
    const std::vector<uint32_t>& GetPublished() const {
        return _published;
    }
    const glm::mat4& Shown(uint32_t row) const {
        return _chunks[row / ROWS]->shown[row % ROWS];
    }
    bool IsShown(uint32_t row) const {
        return _chunks[row / ROWS]->isShown[row % ROWS] != 0;
    }

    // For languages that write to the rows themselves. None of this ever moves.
    struct Place {
        glm::vec3 position;
        glm::vec3 rotation;
        glm::vec3 scale;
    };
    // After writing, add MOVED for a position, or TURNED for a rotation or a scale, to
    // the state, and set the changed flag. While the state has UNREAD, the rotation is
    // not there yet: GetRotation() brings it.
    static constexpr uint8_t MOVED = 1;
    static constexpr uint8_t TURNED = 2;
    static constexpr uint8_t UNREAD = 4;
    Place* GetPlace(uint32_t row) {
        return &At(row);
    }
    uint8_t* GetState(uint32_t row) {
        return &State(row);
    }
    uint8_t* GetChangedFlag() {
        return &_hasChanges;
    }

private:
    static constexpr uint32_t ROWS = 1024;
    static constexpr uint8_t STALE = 8;// its parent is somewhere else
    static constexpr uint8_t UNSHOWN = 16;// the renderer has not got it yet
    static constexpr uint8_t INACTIVE = 32;
    static constexpr uint8_t PENDING = MOVED | TURNED | STALE;

    struct Family {
        uint32_t parent = NONE;
        uint32_t firstChild = NONE;
        uint32_t next = NONE;
        uint32_t previous = NONE;
    };
    struct Chunk {
        std::array<uint8_t, ROWS> states{};
        std::array<Place, ROWS> places;
        std::array<glm::mat4, ROWS> locals;
        std::array<glm::mat4, ROWS> worlds;
        std::array<Family, ROWS> links;
        std::array<glm::mat4, ROWS> shown;
        std::array<uint8_t, ROWS> isShown;
    };
    // Of a fixed size, for the renderer may be reading while the game adds rows.
    std::array<std::unique_ptr<Chunk>, 4096> _chunks;
    std::vector<uint32_t> _free;
    std::vector<uint32_t> _published;
    uint32_t _count = 0;
    uint8_t _hasChanges = 0;

    Place& At(uint32_t row) const {
        return _chunks[row / ROWS]->places[row % ROWS];
    }
    uint8_t& State(uint32_t row) const {
        return _chunks[row / ROWS]->states[row % ROWS];
    }
    Family& Links(uint32_t row) const {
        return _chunks[row / ROWS]->links[row % ROWS];
    }
    void Mark(uint32_t row, uint8_t what) {
        State(row) |= what;
        _hasChanges = 1;
    }
    void Unlink(uint32_t row);
    static void Compose(Chunk& chunk, uint32_t i);
    void Resolve(uint32_t row);
    void Show(uint32_t row);
};
