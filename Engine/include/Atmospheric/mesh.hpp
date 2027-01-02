#pragma once
#include "buffer.hpp"
#include "bullet_collision.hpp"
#include "frustum.hpp"
#include "globals.hpp"
#include "material.hpp"
#include "shader.hpp"
#include "vertex.hpp"
#include <cstdint>
#include <glm/gtc/quaternion.hpp>
#include <glm/vec3.hpp>
#include <memory>
#include <optional>
#include <vector>

class InstanceBuffer;

enum class MeshType {
    PRIM = 0,
    TERRAIN = 1,
    SKY = 2,
    DEBUG = 3,// Debug lines, wireframes
    CANVAS = 4,// UI/Canvas elements
    VOXEL = 5,// Voxel chunk meshes
    GRASS = 6// Streamed grass-blade cells (wind-animated in grass.vert)
};

enum class UpdateFrequency {
    Static,// One-time upload, never changes (normal 3D models)
    Dynamic,// May change per frame (debug lines, canvas, particles)
    Stream// Always changes per frame
};

class Mesh {
public:
    MeshType type;
    UpdateFrequency updateFreq = UpdateFrequency::Static;
    size_t vertCount = 0;
    size_t triCount = 0;
    bool initialized = false;
    GLuint vao = 0;
    GLuint ibo = 0;

    Mesh(MeshType type = MeshType::PRIM);
    ~Mesh();

    void Initialize(const std::vector<Vertex>& verts);
    void Initialize(const std::vector<Vertex>& verts, const std::vector<uint16_t>& tris);
    // Attach a parallel per-vertex skinning stream (joints/weights) at attribute
    // locations 9/10 on this mesh's VAO. Call after Initialize (GL path only).
    void UploadSkinData(const std::vector<SkinVertex>& skin);

    // Draws indexed geometry once for each of `count` places, which reach the vertex
    // shader as `layout(location = 5) in mat4 World` (OpenGL only).
    void DrawInstances(const InstanceBuffer& places, uint32_t first, uint32_t count, GLenum primitive);

    // Another number whenever the geometry has changed, and never that of another mesh.
    uint64_t GetRevision() const {
        return _revision;
    }

    // Dynamic update methods for per-frame geometry (legacy)
    template<typename VertexType>
    void UpdateDynamic(const std::vector<VertexType>& verts, GLenum primType = GL_TRIANGLES);

    // Update with voxel vertex data (uses internal RenderMesh)
    void Update(const std::vector<VoxelVertex>& vertices);

    // Instanced grass: a shared canonical 9-vertex blade (location 0) plus a
    // per-blade instance buffer (locations 5-6, step-per-instance), stored in
    // an RHI VertexFormat::Grass RenderMesh on both backends.
    // InitGrassInstanced uploads the canonical blade once; UploadGrassInstances
    // refreshes the per-cell instance data; Buffer::Draw emits the instanced
    // draw (9 vertices x instanceCount).
    void InitGrassInstanced();
    void UploadGrassInstances(const std::vector<GrassInstance>& instances);
    size_t instanceCount = 0;

    // Check if this mesh uses the new RenderMesh system
    bool UsesRenderMesh() const {
        return _renderMeshHandle.IsValid();
    }

    // Get the RenderMesh handle (for rendering)
    RenderMeshHandle GetRenderMeshHandle() const {
        return _renderMeshHandle;
    }

    GLenum GetPrimitiveType() const {
        return _primitiveType;
    }

    // Local-space AABB (min/max). Frustum culling transforms this to world
    // space via AABB::Transform each frame. Empty (min == max) means "no
    // bounds set" — callers skip culling in that case.
    const AABB& GetBounds() const {
        return _bounds;
    }

    void SetBounds(const AABB& bounds) {
        _bounds = bounds;
    }

    void SetBounds(glm::vec3 min, glm::vec3 max) {
        _bounds = { min, max };
    }

    MaterialHandle GetMaterial() const {
        return _material;
    }

    void SetMaterial(MaterialHandle material) {
        _material = material;
    };

    // Non-owning observer; the Mesh owns the shape.
    btCollisionShape* GetShape() const {
        return _shape.get();
    }

    // Takes ownership of a heap-allocated shape (callers pass `new btXxxShape(...)`).
    void SetShape(btCollisionShape* shape) {
        _shape.reset(shape);
    }

    void SetShapeLocalScaling(glm::vec3 localScaling);

    void AddCapsuleShape(float radius, float height);

private:
    GLuint vbo, ebo;
    uint64_t _revision = 0;
    // What the instance attributes point at.
    uint64_t _placesSerial = 0;
    uint32_t _firstPlace = 0;
    GLuint _skinVbo = 0;// parallel skinning attributes (joints/weights); 0 until UploadSkinData
    GLenum _primitiveType = GL_TRIANGLES;
    AABB _bounds;

    // Stable reference into AssetManager's material table; never dangles
    // (resolves to nullptr after the material is unloaded).
    MaterialHandle _material;
    std::unique_ptr<btCollisionShape> _shape;

    // New RenderMesh-based storage (used by Update methods)
    RenderMeshHandle _renderMeshHandle;

    template<typename VertexType> void InitializeDynamic(GLenum primType);
};
