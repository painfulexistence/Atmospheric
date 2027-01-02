#include "render_list.hpp"
#include "transforms.hpp"
#include <algorithm>
#include <cmath>

static uint64_t NextVersion() {
    static uint64_t version = 0;
    return ++version;
}

void RenderList::Places::Touch() {
    previous = 0;
    version = NextVersion();
}

void RenderList::Places::Touch(uint32_t from, uint32_t to) {
    previous = version;
    changedFrom = from;
    changedTo = to;
    version = NextVersion();
}

// ── The game's side ──────────────────────────────────────────────────────────

void RenderList::Note(uint32_t item) {
    if (_items[item].isNoted) return;
    _items[item].isNoted = true;
    _noted.push_back(item);
}

uint32_t RenderList::Add(uint32_t row, uint32_t mesh, uint32_t material) {
    uint32_t item;
    if (_freeItems.empty()) {
        item = static_cast<uint32_t>(_items.size());
        _items.emplace_back();
    } else {
        item = _freeItems.back();
        _freeItems.pop_back();
        _items[item] = {};
    }
    _items[item].row = row;
    _items[item].mesh = mesh;
    _items[item].material = material;
    Note(item);
    return item;
}

void RenderList::Change(uint32_t item, uint32_t mesh, uint32_t material) {
    _items[item].mesh = mesh;
    _items[item].material = material;
    Note(item);
}

void RenderList::Remove(uint32_t item) {
    _items[item].isGone = true;
    Note(item);
}

void RenderList::Submit(
    uint32_t mesh, uint32_t material, const glm::vec3& anchor, const glm::mat4* places, uint32_t count
) {
    _submitting.push_back({ mesh, material, anchor, static_cast<uint32_t>(_submittingPlaces.size()), count });
    _submittingPlaces.insert(_submittingPlaces.end(), places, places + count);
}

// ── In between ───────────────────────────────────────────────────────────────

void RenderList::Link(uint32_t item) {
    const uint32_t row = _items[item].row;
    if (row >= _itemsOfRows.size()) _itemsOfRows.resize(std::max<size_t>(row + 1, _itemsOfRows.size() * 2), NONE);
    _items[item].next = _itemsOfRows[row];
    _itemsOfRows[row] = item;
    _items[item].isLinked = true;
}

void RenderList::Unlink(uint32_t item) {
    if (!_items[item].isLinked) return;
    uint32_t* at = &_itemsOfRows[_items[item].row];
    while (*at != item)
        at = &_items[*at].next;
    *at = _items[item].next;
}

uint32_t RenderList::FindGroup(uint32_t mesh, uint32_t material) {
    const uint64_t key = static_cast<uint64_t>(mesh) << 32 | material;
    if (const auto found = _groupsByLook.find(key); found != _groupsByLook.end()) return found->second;
    uint32_t group;
    if (_freeGroups.empty()) {
        group = static_cast<uint32_t>(_groups.size());
        _groups.emplace_back();
    } else {
        group = _freeGroups.back();
        _freeGroups.pop_back();
        _groups[group] = {};
    }
    _groups[group].mesh = mesh;
    _groups[group].material = material;
    _groups[group].isUsed = true;
    _groupsByLook[key] = group;
    return group;
}

static void Widen(uint32_t& from, uint32_t& to, uint32_t index) {
    from = std::min(from, index);
    to = std::max(to, index + 1);
}

void RenderList::Join(uint32_t item) {
    const uint32_t at = FindGroup(_items[item].mesh, _items[item].material);
    Group& group = _groups[at];
    _items[item].group = at;
    _items[item].index = static_cast<uint32_t>(group.items.size());
    group.items.push_back(item);
    group.places.data.emplace_back();
    for (auto& column : group.boxes)
        column.push_back(0.0f);
}

// The last of the group takes its place.
void RenderList::Leave(uint32_t item) {
    if (_items[item].group == NONE) return;
    Group& group = _groups[_items[item].group];
    const uint32_t index = _items[item].index;
    const uint32_t last = group.items.back();
    group.items[index] = last;
    group.places.data[index] = group.places.data.back();
    for (auto& column : group.boxes) {
        column[index] = column.back();
        column.pop_back();
    }
    _items[last].index = index;
    group.items.pop_back();
    group.places.data.pop_back();
    Widen(group.changedFrom, group.changedTo, index);
    _items[item].group = NONE;
}

void RenderList::SetBox(Group& group, uint32_t index) {
    const glm::mat4& place = group.places.data[index];
    const AABB& box = group.look.bounds;
    const glm::vec3 middle = glm::vec3(place * glm::vec4(box.GetCenter(), 1.0f));
    const glm::vec3 size = box.GetSize() * 0.5f;
    const glm::vec3 half = glm::abs(glm::vec3(place[0])) * size.x + glm::abs(glm::vec3(place[1])) * size.y
                           + glm::abs(glm::vec3(place[2])) * size.z;
    for (int axis = 0; axis < 3; ++axis) {
        group.boxes[axis][index] = middle[axis];
        group.boxes[3 + axis][index] = half[axis];
    }
}

void RenderList::Put(uint32_t item, const glm::mat4& place) {
    Group& group = _groups[_items[item].group];
    const uint32_t index = _items[item].index;
    group.places.data[index] = place;
    SetBox(group, index);
    Widen(group.changedFrom, group.changedTo, index);
}

void RenderList::Publish(const Transforms& transforms, std::vector<Cloud> clouds) {
    for (const uint32_t item : _noted) {
        _items[item].isNoted = false;
        Leave(item);
        if (_items[item].isGone) {
            Unlink(item);
            _freeItems.push_back(item);
            continue;
        }
        if (!_items[item].isLinked) Link(item);
        if (!_items[item].mesh || !transforms.IsShown(_items[item].row)) continue;
        Join(item);
        Put(item, transforms.Shown(_items[item].row));
    }
    _noted.clear();

    for (const uint32_t row : transforms.GetPublished()) {
        if (row >= _itemsOfRows.size()) continue;
        const bool isShown = transforms.IsShown(row);
        for (uint32_t item = _itemsOfRows[row]; item != NONE; item = _items[item].next) {
            if (!isShown || !_items[item].mesh) {
                Leave(item);
                continue;
            }
            if (_items[item].group == NONE) Join(item);
            Put(item, transforms.Shown(row));
        }
    }

    _clouds = std::move(clouds);
    _submitted.clear();
    _submitted.swap(_submitting);
    _submittedPlaces.clear();
    _submittedPlaces.swap(_submittingPlaces);
}

// ── The renderer's side ──────────────────────────────────────────────────────

// False when there is nothing to draw it with.
bool RenderList::Refresh(Group& group) {
    const bool hadLook = group.look.mesh != nullptr;
    const AABB bounds = group.look.bounds;
    const bool wasAlwaysDrawn = group.look.isAlwaysDrawn;
    group.look = {};
    if (!_resolve(group.mesh, group.material, group.look)) return false;
    if (!hadLook || group.look.bounds.min != bounds.min || group.look.bounds.max != bounds.max
        || group.look.isAlwaysDrawn != wasAlwaysDrawn) {
        for (uint32_t i = 0; i < group.items.size(); ++i)
            SetBox(group, i);
        group.places.Touch();
    } else if (group.changedFrom != NONE) {
        const auto size = static_cast<uint32_t>(group.places.data.size());
        group.places.Touch(std::min(group.changedFrom, size), std::min(group.changedTo, size));
    }
    group.changedFrom = NONE;
    group.changedTo = 0;
    return true;
}

void RenderList::Select(Group& group, Viewer viewer) {
    Selection& selection = group.selections[viewer];
    const bool isSame = selection.version == group.places.version;
    if (isSame && selection.views == _viewVersions[viewer]) return;
    selection.version = group.places.version;
    selection.views = _viewVersions[viewer];
    const auto count = static_cast<uint32_t>(group.items.size());
    if (group.look.isAlwaysDrawn || group.look.bounds.IsEmpty()) {
        selection.isAll = true;
        return;
    }

    // How far inside the nearest plane each box reaches, a plane at a time: loops this
    // plain are done several at once.
    _seen.assign(count, 0);
    const auto& [x, y, z, width, height, depth] = group.boxes;
    for (const Frustum& frustum : _views[viewer]) {
        _margins.assign(count, INFINITY);
        float* margins = _margins.data();
        for (const glm::vec4& plane : frustum.GetPlanes()) {
            const glm::vec3 size = glm::abs(glm::vec3(plane));
            const float *px = x.data(), *py = y.data(), *pz = z.data();
            const float *pw = width.data(), *ph = height.data(), *pd = depth.data();
            for (uint32_t i = 0; i < count; ++i) {
                const float margin = plane.x * px[i] + plane.y * py[i] + plane.z * pz[i] + plane.w + size.x * pw[i]
                                     + size.y * ph[i] + size.z * pd[i];
                margins[i] = margin < margins[i] ? margin : margins[i];
            }
        }
        uint8_t* seen = _seen.data();
        for (uint32_t i = 0; i < count; ++i)
            seen[i] |= margins[i] >= 0.0f;
    }

    uint32_t amount = 0;
    for (const uint8_t seen : _seen)
        amount += seen;
    if (amount == count) {
        selection.isAll = true;
        return;
    }

    _picked.clear();
    for (uint32_t i = 0; i < count; ++i)
        if (_seen[i]) _picked.push_back(i);
    // Looking around often shows the same things as before.
    if (isSame && !selection.isAll && _picked == selection.picked) return;
    selection.isAll = false;
    selection.picked.swap(_picked);
    selection.places.data.resize(amount);
    for (uint32_t i = 0; i < amount; ++i)
        selection.places.data[i] = group.places.data[selection.picked[i]];
    selection.places.Touch();
}

void RenderList::MixIn(
    const Look& look, const glm::mat4* places, uint32_t count, float distance, std::vector<Batch>& out
) {
    const auto first = static_cast<uint32_t>(_mixing.size());
    _mixing.insert(_mixing.end(), places, places + count);
    Batch* last = out.empty() ? nullptr : &out.back();
    if (last && last->places == &_mixed && last->first + last->count == first && last->look.mesh == look.mesh
        && last->look.material == look.material) {
        last->count += count;
    } else {
        out.push_back({ look, &_mixed, first, count, distance });
    }
}

void RenderList::Watch(const glm::vec3& eye, const Views& views) {
    for (int viewer = 0; viewer < VIEWERS; ++viewer)
        if (_views[viewer] != views[viewer] || !_viewVersions[viewer]) _viewVersions[viewer] = NextVersion();
    const bool hasMoved = _eye != eye;
    _views = views;
    _eye = eye;

    _opaque.clear();
    _voxels.clear();
    _transparent.clear();
    for (auto& casters : _casters)
        casters.clear();
    _sorted.clear();
    _mixing.clear();
    _total = 0;
    _drawn = 0;

    const auto distanceTo = [&](const glm::mat4& place) { return glm::distance(glm::vec3(place[3]), eye); };

    for (uint32_t at = 0; at < _groups.size(); ++at) {
        Group& group = _groups[at];
        if (!group.isUsed) continue;
        if (group.items.empty()) {
            _groupsByLook.erase(static_cast<uint64_t>(group.mesh) << 32 | group.material);
            group = {};
            _freeGroups.push_back(at);
            continue;
        }
        _total += static_cast<uint32_t>(group.items.size());
        if (!Refresh(group)) continue;

        for (int viewer = 0; viewer < VIEWERS; ++viewer) {
            if (viewer != EYES && (!group.look.castsShadow || views[viewer].empty())) continue;
            Select(group, static_cast<Viewer>(viewer));
            Selection& selection = group.selections[viewer];
            Places& places = selection.isAll ? group.places : selection.places;
            const auto count = static_cast<uint32_t>(places.data.size());
            if (!count) continue;
            if (viewer != EYES) {
                _casters[viewer].push_back({ group.look, &places, 0, count });
                continue;
            }
            _drawn += count;
            if (group.look.kind == Look::Kind::Transparent) {
                for (uint32_t i = 0; i < count; ++i)
                    _sorted.push_back(
                        { group.look.queue, distanceTo(places.data[i]), at, selection.isAll ? i : selection.picked[i] }
                    );
                continue;
            }
            if (hasMoved || group.measured != places.version) {
                group.measured = places.version;
                float nearest = INFINITY;
                for (const glm::mat4& place : places.data) {
                    const glm::vec3 way = glm::vec3(place[3]) - eye;
                    nearest = std::min(nearest, glm::dot(way, way));
                }
                group.distance = std::sqrt(nearest);
            }
            (group.look.kind == Look::Kind::Voxels ? _voxels : _opaque)
                .push_back({ group.look, &places, 0, count, group.distance });
        }
    }

    // Each of these is drawn whole or not at all.
    const auto firstCloud = static_cast<uint32_t>(_groups.size());
    const size_t wholes = _clouds.size() + _submitted.size();
    _total += static_cast<uint32_t>(wholes);
    std::vector<Look> looks(wholes);
    for (uint32_t i = 0; i < wholes; ++i) {
        const bool isCloud = i < _clouds.size();
        const uint32_t mesh = isCloud ? _clouds[i].mesh : _submitted[i - _clouds.size()].mesh;
        const uint32_t material = isCloud ? _clouds[i].material : _submitted[i - _clouds.size()].material;
        if (!_resolve(mesh, material, looks[i])) looks[i].mesh = nullptr;
    }
    for (int viewer = 0; viewer < VIEWERS; ++viewer) {
        if (viewer != EYES && views[viewer].empty()) continue;
        for (uint32_t i = 0; i < wholes; ++i) {
            const Look& look = looks[i];
            if (!look.mesh || (viewer != EYES && !look.castsShadow)) continue;
            const Cloud* cloud = i < _clouds.size() ? &_clouds[i] : nullptr;
            const Submitted* submitted = cloud ? nullptr : &_submitted[i - _clouds.size()];
            const uint32_t count = cloud ? static_cast<uint32_t>(cloud->places->data.size()) : submitted->count;
            if (!count) continue;
            if (cloud && !look.isAlwaysDrawn
                && std::none_of(views[viewer].begin(), views[viewer].end(), [&](const Frustum& frustum) {
                       return frustum.Intersects(cloud->bounds);
                   }))
                continue;
            const float distance = glm::distance(cloud ? cloud->anchor : submitted->anchor, eye);
            if (viewer == EYES) ++_drawn;
            if (viewer == EYES && look.kind == Look::Kind::Transparent) {
                _sorted.push_back({ look.queue, distance, firstCloud + i, 0 });
                continue;
            }
            std::vector<Batch>& out = viewer != EYES                    ? _casters[viewer]
                                      : look.kind == Look::Kind::Voxels ? _voxels
                                                                        : _opaque;
            if (cloud)
                out.push_back({ look, cloud->places.get(), 0, count, distance });
            else
                MixIn(look, &_submittedPlaces[submitted->first], count, distance, out);
        }
    }

    const auto nearFirst = [](const Batch& a, const Batch& b) {
        return a.look.queue != b.look.queue ? a.look.queue < b.look.queue : a.distance < b.distance;
    };
    std::stable_sort(_opaque.begin(), _opaque.end(), nearFirst);
    std::stable_sort(_voxels.begin(), _voxels.end(), nearFirst);

    std::stable_sort(_sorted.begin(), _sorted.end(), [](const Sorted& a, const Sorted& b) {
        return a.queue != b.queue ? a.queue < b.queue : a.distance > b.distance;
    });
    for (const Sorted& one : _sorted) {
        if (one.group < firstCloud) {
            const Group& group = _groups[one.group];
            MixIn(group.look, &group.places.data[one.index], 1, one.distance, _transparent);
        } else if (const uint32_t i = one.group - firstCloud; i < _clouds.size()) {
            Places& places = *_clouds[i].places;
            _transparent.push_back({ looks[i], &places, 0, static_cast<uint32_t>(places.data.size()), one.distance });
        } else {
            const Submitted& submitted = _submitted[i - _clouds.size()];
            MixIn(looks[i], &_submittedPlaces[submitted.first], submitted.count, one.distance, _transparent);
        }
    }
    if (_mixing != _mixed.data) {
        _mixed.data.swap(_mixing);
        _mixed.Touch();
    }

    for (const Viewer viewer : { SUN, LAMP }) {
        std::vector<uint64_t> signs;
        bool isAnimated = false;
        for (const Batch& batch : _casters[viewer]) {
            signs.insert(signs.end(), { batch.look.shape, batch.places->version, batch.first, batch.count });
            isAnimated |= batch.look.isAnimated;
        }
        if (isAnimated || signs != _casterSigns[viewer]) _casterVersions[viewer] = NextVersion();
        _casterSigns[viewer].swap(signs);
    }
}
