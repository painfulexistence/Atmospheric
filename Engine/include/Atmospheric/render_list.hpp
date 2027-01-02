#pragma once
#include "frustum.hpp"
#include <array>
#include <cstdint>
#include <functional>
#include <glm/glm.hpp>
#include <memory>
#include <unordered_map>
#include <vector>

class InstanceBuffer;
class Material;
class Mesh;
class Transforms;

// What there is to draw in the 3D world.
//
// Objects with the same mesh and material are kept in a group, place beside place, and
// stay there from frame to frame: one that moves has its place written again, and nothing
// else is touched. Each frame the groups are held against what can be seen, and every
// group that has anything in view becomes one draw.
//
// Add(), Change(), Remove() and Submit() are for the game and only take note. Publish()
// carries that out, while neither the game nor the renderer runs; the rest is for the
// renderer.
class RenderList {
public:
    static constexpr uint32_t NONE = 0xffffffff;

    // What a mesh and a material come to. Looked up each frame, as both may be changed.
    struct Look {
        Mesh* mesh = nullptr;
        Material* material = nullptr;
        enum class Kind { Opaque, Transparent, Voxels } kind = Kind::Opaque;
        int queue = 0;
        AABB bounds;// of the mesh; empty when it is not known
        bool isAlwaysDrawn = false;
        bool castsShadow = true;
        bool isAnimated = false;// its shape is another one each frame
        uint64_t shape = 0;// changes with whatever else its shadow depends on
    };
    // False when there is nothing to draw. Material 0 is the mesh's own.
    using Resolver = std::function<bool(uint32_t mesh, uint32_t material, Look& look)>;

    // Places in the world, one after another, and their copy on the GPU.
    struct Places {
        std::vector<glm::mat4> data;
        uint64_t version = 0;// no two Places ever have the same one
        // What is different from the version before, when only a part is.
        uint64_t previous = 0;
        uint32_t changedFrom = 0;
        uint32_t changedTo = 0;
        std::shared_ptr<InstanceBuffer> buffer;// the renderer's

        void Touch();// all of it is different
        void Touch(uint32_t from, uint32_t to);
    };

    struct Batch {
        Look look;
        Places* places = nullptr;
        uint32_t first = 0;
        uint32_t count = 0;
        float distance = 0.0f;

        const glm::mat4& Place(uint32_t i = 0) const {
            return places->data[first + i];
        }
    };

    // Many instances that are seen or not as one, such as those of a MeshInstancerComponent.
    struct Cloud {
        uint32_t mesh = 0;
        uint32_t material = 0;
        std::shared_ptr<Places> places;
        AABB bounds;
        glm::vec3 anchor{ 0.0f };// where it is for the sake of sorting
    };

    explicit RenderList(Resolver resolve) : _resolve(std::move(resolve)) {
    }

    uint32_t Add(uint32_t row, uint32_t mesh, uint32_t material);
    void Change(uint32_t item, uint32_t mesh, uint32_t material);
    void Remove(uint32_t item);
    // For one frame.
    void Submit(uint32_t mesh, uint32_t material, const glm::vec3& anchor, const glm::mat4* places, uint32_t count = 1);

    void Publish(const Transforms& transforms, std::vector<Cloud> clouds = {});

    // Who is looking: the camera with the views in mirrors and portals, the main light,
    // and a lamp. Each sees what is in any of its frusta.
    enum Viewer { EYES, SUN, LAMP, VIEWERS };
    using Views = std::array<std::vector<Frustum>, VIEWERS>;
    void Watch(const glm::vec3& eye, const Views& views);

    // Near to far.
    const std::vector<Batch>& GetOpaque() const {
        return _opaque;
    }
    const std::vector<Batch>& GetVoxels() const {
        return _voxels;
    }
    // Far to near.
    const std::vector<Batch>& GetTransparent() const {
        return _transparent;
    }
    // What throws the shadows of SUN or LAMP.
    const std::vector<Batch>& GetCasters(Viewer viewer) const {
        return _casters[viewer];
    }
    // Another number whenever those shadows may look different.
    uint64_t GetCasterVersion(Viewer viewer) const {
        return _casterVersions[viewer];
    }
    uint32_t GetTotal() const {
        return _total;
    }
    uint32_t GetDrawn() const {
        return _drawn;
    }

private:
    struct Item {
        uint32_t row = NONE;
        uint32_t mesh = 0;
        uint32_t material = 0;
        uint32_t group = NONE;
        uint32_t index = 0;
        uint32_t next = NONE;// of the same row
        bool isLinked = false;
        bool isGone = false;
        bool isNoted = false;
    };
    struct Selection {
        // What it was made from.
        uint64_t version = 0;
        uint64_t views = 0;
        bool isAll = false;
        std::vector<uint32_t> picked;
        Places places;
    };
    struct Group {
        uint32_t mesh = 0;
        uint32_t material = 0;
        bool isUsed = false;
        Look look;
        std::vector<uint32_t> items;
        Places places;
        // Around each place: the middle, and half the size.
        std::array<std::vector<float>, 6> boxes;
        std::array<Selection, VIEWERS> selections;
        float distance = 0.0f;// of the nearest in view, for the places with this version
        uint64_t measured = 0;
        // Since the last Watch().
        uint32_t changedFrom = NONE;
        uint32_t changedTo = 0;
    };
    struct Submitted {
        uint32_t mesh;
        uint32_t material;
        glm::vec3 anchor;
        uint32_t first;
        uint32_t count;
    };
    struct Sorted {
        int queue;
        float distance;
        uint32_t group;// or the cloud or submission, after the groups
        uint32_t index;
    };

    Resolver _resolve;
    std::vector<Item> _items;
    std::vector<uint32_t> _freeItems;
    std::vector<uint32_t> _noted;
    std::vector<uint32_t> _itemsOfRows;
    std::vector<Group> _groups;
    std::vector<uint32_t> _freeGroups;
    std::unordered_map<uint64_t, uint32_t> _groupsByLook;
    std::vector<Cloud> _clouds;
    std::vector<Submitted> _submitting;
    std::vector<Submitted> _submitted;
    std::vector<glm::mat4> _submittingPlaces;
    std::vector<glm::mat4> _submittedPlaces;
    uint32_t _total = 0;
    uint32_t _drawn = 0;

    glm::vec3 _eye{ 0.0f };
    Views _views;
    std::array<uint64_t, VIEWERS> _viewVersions{};
    std::vector<float> _margins;
    std::vector<uint8_t> _seen;
    std::vector<uint32_t> _picked;

    std::vector<Batch> _opaque;
    std::vector<Batch> _voxels;
    std::vector<Batch> _transparent;
    std::array<std::vector<Batch>, VIEWERS> _casters;
    std::array<std::vector<uint64_t>, VIEWERS> _casterSigns;
    std::array<uint64_t, VIEWERS> _casterVersions{};
    std::vector<Sorted> _sorted;
    Places _mixed;// of what belongs to no group, or is not drawn a group at a time
    std::vector<glm::mat4> _mixing;

    void Note(uint32_t item);
    void Link(uint32_t item);
    void Unlink(uint32_t item);
    uint32_t FindGroup(uint32_t mesh, uint32_t material);
    void Join(uint32_t item);
    void Leave(uint32_t item);
    void Put(uint32_t item, const glm::mat4& place);
    static void SetBox(Group& group, uint32_t index);
    bool Refresh(Group& group);
    void Select(Group& group, Viewer viewer);
    void MixIn(const Look& look, const glm::mat4* places, uint32_t count, float distance, std::vector<Batch>& out);
};
