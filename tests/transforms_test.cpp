#include "Atmospheric/transforms.hpp"
#include <catch2/catch_approx.hpp>
#include <catch2/catch_test_macros.hpp>
#include <glm/gtc/matrix_transform.hpp>
#include <glm/gtc/quaternion.hpp>
#include <map>
#include <random>

static bool IsNear(const glm::mat4& a, const glm::mat4& b, float by = 1e-3f) {
    for (int c = 0; c < 4; ++c)
        for (int r = 0; r < 4; ++r)
            if (std::abs(a[c][r] - b[c][r]) > by * (1.0f + std::abs(b[c][r]))) return false;
    return true;
}

static glm::mat4 Compose(const glm::vec3& position, const glm::vec3& rotation, const glm::vec3& scale) {
    return glm::translate(glm::mat4(1.0f), position) * glm::mat4_cast(glm::quat(rotation))
           * glm::scale(glm::mat4(1.0f), scale);
}

static constexpr glm::vec3 ZERO(0.0f);
static constexpr glm::vec3 ONE(1.0f);

TEST_CASE("A child moves with its parent", "[transforms]") {
    Transforms transforms;
    const auto child = transforms.Add({ 1, 0, 0 }, ZERO, ONE);// before its parent, on purpose
    const auto parent = transforms.Add({ 10, 0, 0 }, ZERO, glm::vec3(2.0f));
    transforms.SetParent(child, parent);
    CHECK(transforms.World(child)[3].x == 12.0f);

    transforms.Publish();
    CHECK(transforms.Shown(child)[3].x == 12.0f);
    CHECK_FALSE(transforms.HasMoved(child));

    transforms.SetPosition(parent, { 20, 0, 0 });
    CHECK(transforms.HasMoved(child));
    CHECK(transforms.World(child)[3].x == 22.0f);
    CHECK(transforms.Shown(child)[3].x == 12.0f);// what is being drawn stays as it was
    transforms.Publish();
    CHECK(transforms.Shown(child)[3].x == 22.0f);
    CHECK(transforms.GetPublished().size() == 2);

    transforms.Publish();
    CHECK(transforms.GetPublished().empty());

    transforms.Remove(parent);
    CHECK(transforms.GetParent(child) == Transforms::NONE);
    CHECK(transforms.World(child)[3].x == 1.0f);
}

TEST_CASE("A matrix is taken apart", "[transforms]") {
    Transforms transforms;
    const glm::vec3 position(1, 2, 3), rotation(0.3f, -0.4f, 0.5f), scale(2, 3, 0.5f);
    const auto row = transforms.Add(ZERO, ZERO, ONE);
    transforms.SetLocal(row, Compose(position, rotation, scale));
    for (int axis = 0; axis < 3; ++axis) {
        CHECK(transforms.GetPosition(row)[axis] == Catch::Approx(position[axis]));
        CHECK(transforms.GetRotation(row)[axis] == Catch::Approx(rotation[axis]));
        CHECK(transforms.GetScale(row)[axis] == Catch::Approx(scale[axis]));
    }

    // Changing one of the three keeps the others, a mirrored scale included.
    const glm::vec3 mirrored(-2, 3, 0.5f);
    transforms.SetLocal(row, Compose(position, rotation, mirrored));
    transforms.SetScale(row, transforms.GetScale(row) * 2.0f);
    CHECK(IsNear(transforms.World(row), Compose(position, rotation, mirrored * 2.0f)));

    const auto parent = transforms.Add({ 5, 5, 5 }, { 0, 1, 0 }, glm::vec3(2.0f));
    transforms.SetParent(row, parent);
    const glm::mat4 world = Compose({ -1, 0, 4 }, { 1, 0, 0 }, ONE);
    transforms.SetWorld(row, world);
    CHECK(IsNear(transforms.World(row), world));
}

// Anything in any order, compared with working everything out from the top each time.
TEST_CASE("Columns agree with the plain way", "[transforms]") {
    struct Node {
        glm::mat4 local;
        uint32_t parent = Transforms::NONE;
        bool isActive = true;
    };
    Transforms transforms;
    std::map<uint32_t, Node> nodes;
    std::mt19937 random(7);
    const auto below = [&](uint32_t n) { return random() % n; };
    const auto number = [&] { return static_cast<float>(below(2000)) / 1000.0f - 1.0f; };
    const auto any = [&] { return std::next(nodes.begin(), below(static_cast<uint32_t>(nodes.size())))->first; };
    const auto world = [&](uint32_t row) {
        glm::mat4 result = nodes[row].local;
        for (auto at = nodes[row].parent; at != Transforms::NONE; at = nodes[at].parent)
            result = nodes[at].local * result;
        return result;
    };

    for (int step = 0; step < 20000; ++step) {
        const auto kind = below(100);
        if (nodes.size() < 5 || kind < 12) {
            const glm::vec3 position(number(), number(), number()), rotation(number(), number(), number());
            const auto row = transforms.Add(position, rotation, ONE);
            REQUIRE(nodes.count(row) == 0);
            nodes[row] = { Compose(position, rotation, ONE) };
        } else if (kind < 20) {
            const auto row = any();
            transforms.Remove(row);
            nodes.erase(row);
            for (auto& [_, node] : nodes)
                if (node.parent == row) node.parent = Transforms::NONE;
        } else if (kind < 35) {
            const auto row = any();
            auto parent = below(4) ? any() : Transforms::NONE;
            for (auto at = parent; at != Transforms::NONE; at = nodes[at].parent)
                if (at == row) parent = Transforms::NONE;
            transforms.SetParent(row, parent);
            nodes[row].parent = parent;
        } else if (kind < 60) {
            const auto row = any();
            const glm::vec3 position(number(), number(), number());
            transforms.SetPosition(row, position);
            nodes[row].local[3] = glm::vec4(position, 1.0f);
        } else if (kind < 70) {
            const auto row = any();
            const glm::vec3 rotation(number(), number(), number());
            transforms.SetRotation(row, rotation);
            nodes[row].local = Compose(nodes[row].local[3], rotation, ONE);
        } else if (kind < 75) {
            const auto row = any();
            const glm::mat4 local = Compose({ number(), 0, 0 }, { 0, number(), 0 }, ONE);
            transforms.SetLocal(row, local);
            nodes[row].local = local;
        } else if (kind < 80) {
            const auto row = any();
            nodes[row].isActive = !nodes[row].isActive;
            transforms.SetActive(row, nodes[row].isActive);
        } else if (kind < 92) {
            const auto row = any();
            REQUIRE(IsNear(transforms.World(row), world(row), 1e-2f));
        } else {
            std::map<uint32_t, glm::mat4> before;
            for (const auto& [row, _] : nodes)
                before[row] = transforms.Shown(row);
            transforms.Publish();
            std::map<uint32_t, int> published;
            for (const auto row : transforms.GetPublished())
                REQUIRE(++published[row] == 1);
            for (const auto& [row, node] : nodes) {
                REQUIRE(IsNear(transforms.Shown(row), world(row), 1e-2f));
                REQUIRE(transforms.IsShown(row) == node.isActive);
                if (!published.count(row)) REQUIRE(before[row] == transforms.Shown(row));
            }
        }
    }
}
