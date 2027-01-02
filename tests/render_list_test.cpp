#include "Atmospheric/render_list.hpp"
#include "Atmospheric/transforms.hpp"
#include <algorithm>
#include <catch2/catch_test_macros.hpp>
#include <glm/gtc/matrix_transform.hpp>
#include <map>
#include <random>
#include <set>
#include <tuple>

using Look = RenderList::Look;

// Mesh n is a cube 2 wide; material 2 is transparent, 3 throws no shadow, 9 is missing.
static bool Resolve(uint32_t mesh, uint32_t material, Look& look) {
    if (material == 9) return false;
    look.mesh = reinterpret_cast<Mesh*>(static_cast<uintptr_t>(mesh));
    look.material = reinterpret_cast<Material*>(static_cast<uintptr_t>(material));
    look.kind = material == 2 ? Look::Kind::Transparent : Look::Kind::Opaque;
    look.queue = material == 2 ? 3000 : 2000;
    look.bounds = AABB(glm::vec3(-1.0f), glm::vec3(1.0f));
    look.castsShadow = material != 3;
    look.shape = mesh;
    return true;
}

static constexpr glm::vec3 ZERO(0.0f);
static constexpr glm::vec3 ONE(1.0f);

// Sees x and y from -10 to 10 around `center`, and every z the tests use.
static Frustum Around(const glm::vec3& center) {
    return { glm::translate(glm::ortho(-10.0f, 10.0f, -10.0f, 10.0f, -100.0f, 100.0f), -center) };
}

using Drawn = std::multiset<std::tuple<uintptr_t, uintptr_t, float, float, float>>;

static Drawn Collect(std::initializer_list<const std::vector<RenderList::Batch>*> lists) {
    Drawn drawn;
    for (const auto* list : lists)
        for (const auto& batch : *list)
            for (uint32_t i = 0; i < batch.count; ++i) {
                const glm::vec3 at(batch.Place(i)[3]);
                drawn.emplace(
                    reinterpret_cast<uintptr_t>(batch.look.mesh),
                    reinterpret_cast<uintptr_t>(batch.look.material),
                    at.x,
                    at.y,
                    at.z
                );
            }
    return drawn;
}

static uint32_t Count(const std::vector<RenderList::Batch>& batches) {
    uint32_t count = 0;
    for (const auto& batch : batches)
        count += batch.count;
    return count;
}

TEST_CASE("Objects alike are one draw, and only what is in view", "[render list]") {
    Transforms transforms;
    RenderList list(Resolve);
    for (int i = 0; i < 20; ++i)
        list.Add(transforms.Add({ i * 4, 0, 0 }, ZERO, ONE), 1, 1);
    list.Add(transforms.Add(ZERO, ZERO, ONE), 2, 1);
    list.Add(transforms.Add(ZERO, ZERO, ONE), 2, 9);// has no material
    transforms.Publish();
    list.Publish(transforms);
    list.Watch(ZERO, { { { Around(ZERO) }, {}, {} } });

    CHECK(list.GetOpaque().size() == 2);
    CHECK(Count(list.GetOpaque()) == 3 + 1);// at 0, 4 and 8; the one at 12 begins at 11
    CHECK(list.GetTotal() == 22);
    CHECK(list.GetCasters(RenderList::SUN).empty());

    // From two sides at once, as with a mirror.
    list.Watch(ZERO, { { { Around(ZERO), Around({ 76, 0, 0 }) }, {}, {} } });
    CHECK(Count(list.GetOpaque()) == 3 + 1 + 3);
}

TEST_CASE("What is transparent is drawn from far to near", "[render list]") {
    Transforms transforms;
    RenderList list(Resolve);
    for (const float z : { 3.0f, 1.0f, 4.0f, 2.0f })
        list.Add(transforms.Add({ 0, 0, z }, ZERO, ONE), z == 2.0f ? 2 : 1, 2);
    transforms.Publish();
    list.Publish(transforms);
    list.Watch(ZERO, { { { Around(ZERO) }, {}, {} } });
    const auto& batches = list.GetTransparent();
    REQUIRE(batches.size() == 3);// 4 and 3 together, then 2, then 1
    CHECK(batches[0].count == 2);
    CHECK(batches[0].Place(0)[3].z == 4.0f);
    CHECK(batches[0].Place(1)[3].z == 3.0f);
    CHECK(batches[1].Place()[3].z == 2.0f);
    CHECK(batches[2].Place()[3].z == 1.0f);
}

TEST_CASE("Nothing is uploaded again while nothing changes", "[render list]") {
    Transforms transforms;
    RenderList list(Resolve);
    std::vector<uint32_t> rows;
    for (int i = 0; i < 100; ++i) {
        rows.push_back(transforms.Add({ i * 0.1f, 0, 0 }, ZERO, ONE));
        list.Add(rows.back(), 1, 1);
    }
    const RenderList::Views views = { { { Around(ZERO) }, { Around(ZERO) }, {} } };
    const auto frame = [&] {
        transforms.Publish();
        list.Publish(transforms);
        list.Watch(ZERO, views);
    };
    frame();
    REQUIRE(list.GetOpaque().size() == 1);
    const uint64_t version = list.GetOpaque()[0].places->version;
    const uint64_t casters = list.GetCasterVersion(RenderList::SUN);
    frame();
    CHECK(list.GetOpaque()[0].places->version == version);
    CHECK(list.GetCasterVersion(RenderList::SUN) == casters);

    transforms.SetPosition(rows[40], { 5, 0, 0 });
    frame();
    const RenderList::Places& places = *list.GetOpaque()[0].places;
    CHECK(places.version != version);
    CHECK(places.previous == version);
    CHECK(places.changedTo - places.changedFrom == 1);
    CHECK(list.GetCasterVersion(RenderList::SUN) != casters);
}

TEST_CASE("Clouds and what is submitted last as long as they are given", "[render list]") {
    Transforms transforms;
    RenderList list(Resolve);
    auto places = std::make_shared<RenderList::Places>();
    places->data = { glm::mat4(1.0f), glm::translate(glm::mat4(1.0f), { 5, 0, 0 }) };
    places->Touch();
    const glm::mat4 place(1.0f);
    const auto frame = [&](std::vector<RenderList::Cloud> clouds, const glm::vec3& center) {
        transforms.Publish();
        list.Publish(transforms, std::move(clouds));
        list.Watch(ZERO, { { { Around(center) }, { Around(center) }, {} } });
    };
    const RenderList::Cloud cloud{ 1, 1, places, AABB({ -1, -1, -1 }, { 6, 1, 1 }), ZERO };
    list.Submit(2, 1, ZERO, &place);
    list.Submit(2, 1, ZERO, &place);
    frame({ cloud }, ZERO);
    CHECK(list.GetOpaque().size() == 2);
    CHECK(Count(list.GetOpaque()) == 4);
    CHECK(Count(list.GetCasters(RenderList::SUN)) == 4);
    frame({ cloud }, { 50, 0, 0 });
    CHECK(list.GetOpaque().empty());
    frame({}, ZERO);
    CHECK(list.GetOpaque().empty());
}

// Against a list made from scratch each frame.
TEST_CASE("The list is right after any changes", "[render list]") {
    std::mt19937 random(7);
    const auto any = [&](int n) { return static_cast<int>(random() % n); };
    struct Object {
        uint32_t row, item, mesh, material;
        bool isActive = true;
    };
    Transforms transforms;
    RenderList list(Resolve);
    std::vector<Object> objects;
    const auto place = [&] { return glm::vec3(any(41) - 20, any(41) - 20, any(11) - 5); };

    for (int frame = 0; frame < 400; ++frame) {
        for (int change = any(6); change > 0; --change) {
            const int kind = any(6);
            if (kind == 0 || objects.size() < 5) {
                Object object{ transforms.Add(place(), ZERO, ONE), 0, uint32_t(any(3)), uint32_t(1 + any(3)) };
                object.item = list.Add(object.row, object.mesh, object.material);
                objects.push_back(object);
                continue;
            }
            const int at = any(static_cast<int>(objects.size()));
            Object& object = objects[at];
            if (kind == 1) {
                list.Remove(object.item);
                transforms.Remove(object.row);
                objects.erase(objects.begin() + at);
            } else if (kind == 2) {
                object.mesh = any(3);// 0: none
                object.material = 1 + any(3);
                list.Change(object.item, object.mesh, object.material);
            } else if (kind == 3) {
                object.isActive = !object.isActive;
                transforms.SetActive(object.row, object.isActive);
            } else {
                transforms.SetPosition(object.row, place());
            }
        }
        transforms.Publish();
        list.Publish(transforms);

        const glm::vec3 eye = frame % 3 ? glm::vec3(3, 0, 0) : place();
        RenderList::Views views = { { { Around(eye) }, { Around({ -5, 0, 0 }) }, {} } };
        if (any(3) == 0) views[RenderList::EYES].push_back(Around(place()));
        if (any(4) == 0) views[RenderList::LAMP].push_back(Around(place()));
        list.Watch(eye, views);

        std::array<Drawn, RenderList::VIEWERS> expected;
        for (const Object& object : objects) {
            Look look;
            if (!object.isActive || !object.mesh || !Resolve(object.mesh, object.material, look)) continue;
            const glm::vec3 at = transforms.GetPosition(object.row);
            for (int viewer = 0; viewer < RenderList::VIEWERS; ++viewer) {
                if (viewer != RenderList::EYES && !look.castsShadow) continue;
                const AABB box(at - 1.0f, at + 1.0f);
                if (std::any_of(views[viewer].begin(), views[viewer].end(), [&](const Frustum& frustum) {
                        return frustum.Intersects(box);
                    }))
                    expected[viewer].emplace(object.mesh, object.material, at.x, at.y, at.z);
            }
        }
        REQUIRE(Collect({ &list.GetOpaque(), &list.GetTransparent() }) == expected[RenderList::EYES]);
        REQUIRE(Collect({ &list.GetCasters(RenderList::SUN) }) == expected[RenderList::SUN]);
        REQUIRE(Collect({ &list.GetCasters(RenderList::LAMP) }) == expected[RenderList::LAMP]);
    }
}
