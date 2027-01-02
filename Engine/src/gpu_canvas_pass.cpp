#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
#include "gpu_canvas_pass.hpp"
#include "gfx_factory.hpp"
#include "gpu_pipeline.hpp"
#include <algorithm>
#include <cstring>
#include <glm/gtc/matrix_transform.hpp>
#include <glm/gtc/type_ptr.hpp>

GPUCanvasPass::~GPUCanvasPass() {
    for (auto& [id, entry] : _texBGCache)
        wgpuBindGroupRelease(entry.bg);
    if (_uniformBG) wgpuBindGroupRelease(_uniformBG);
    if (_uniformBGL) wgpuBindGroupLayoutRelease(_uniformBGL);
    if (_texBGL) wgpuBindGroupLayoutRelease(_texBGL);
    for (auto& [k, p] : _pipelines)
        if (p) wgpuRenderPipelineRelease(p);
    if (_uniformBuf) wgpuBufferRelease(_uniformBuf);
    for (uint32_t s = 0; s < UNIFORM_SLOT_COUNT; ++s) {
        if (_vertexBufs[s]) wgpuBufferRelease(_vertexBufs[s]);
        if (_indexBufs[s]) wgpuBufferRelease(_indexBufs[s]);
        if (_blockBGs[s]) wgpuBindGroupRelease(_blockBGs[s]);
        if (_blockBufs[s]) wgpuBufferRelease(_blockBufs[s]);
    }
    if (_whiteTex) wgpuTextureRelease(_whiteTex);
    if (_samplerLinear) wgpuSamplerRelease(_samplerLinear);
    if (_samplerNearest) wgpuSamplerRelease(_samplerNearest);
}

void GPUCanvasPass::_init(WGPUDevice device, WGPUQueue queue, WGPUTextureFormat format, uint32_t sceneSampleCount) {
    _device = device;
    _queue = queue;
    _sceneFormat = format;
    _sceneSampleCount = sceneSampleCount;

    // ── Buffers (one geometry pair per pass variant — see header) ──────────
    for (uint32_t s = 0; s < UNIFORM_SLOT_COUNT; ++s) {
        _reserve(
            _vertexBufs[s],
            static_cast<uint64_t>(INITIAL_VERTS) * FLOATS_PER_VERT * sizeof(float),
            WGPUBufferUsage_Vertex
        );
        _reserve(_indexBufs[s], static_cast<uint64_t>(INITIAL_INDICES) * sizeof(uint32_t), WGPUBufferUsage_Index);
    }
    {
        // One 256-byte slot per pass variant (world / screen / UI), selected
        // via dynamic offset. A single shared slot is WRONG: WriteBuffer
        // takes effect at submit, not at record time, so when WorldCanvasPass,
        // CanvasPass and UIPass each wrote their viewProj into the same slot
        // during one frame, the LAST write won for all three — world sprites
        // ended up projected with the screen-space ortho matrix.
        WGPUBufferDescriptor d{};
        d.size = UNIFORM_SLOT_COUNT * UNIFORM_SLOT_STRIDE;
        d.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
        _uniformBuf = wgpuDeviceCreateBuffer(device, &d);
    }

    // ── Samplers ─────────────────────────────────────────────────────────────
    // One per filter mode; _getOrCreateTexBG picks per texture based on the
    // filter it was uploaded with, mirroring GL's per-texture glTexParameteri.
    {
        WGPUSamplerDescriptor d = gpuSamplerDesc();
        d.minFilter = WGPUFilterMode_Linear;
        d.magFilter = WGPUFilterMode_Linear;
        _samplerLinear = wgpuDeviceCreateSampler(device, &d);
    }
    {
        WGPUSamplerDescriptor d = gpuSamplerDesc();// defaults: Nearest
        _samplerNearest = wgpuDeviceCreateSampler(device, &d);
    }

    // ── White 1×1 texture ──────────────────────────────────────────────────
    {
        WGPUTextureDescriptor d{};
        d.size = { 1, 1, 1 };
        d.format = WGPUTextureFormat_RGBA8Unorm;
        d.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst;
        d.dimension = WGPUTextureDimension_2D;
        d.mipLevelCount = 1;
        d.sampleCount = 1;
        _whiteTex = wgpuDeviceCreateTexture(device, &d);
        const uint8_t white[4] = { 255, 255, 255, 255 };
        WGPUTexelCopyTextureInfo dst{};
        dst.texture = _whiteTex;
        dst.aspect = WGPUTextureAspect_All;
        WGPUTexelCopyBufferLayout layout{};
        layout.bytesPerRow = 4;
        layout.rowsPerImage = 1;
        WGPUExtent3D extent{ 1, 1, 1 };
        wgpuQueueWriteTexture(queue, &dst, white, 4, &layout, &extent);
    }

    // ── First pipeline: Canvas variant, Alpha blend ────────────────────────
    // Built here up front to populate _uniformBGL and _texBGL. Other
    // (variant, blend) combinations are built on demand by
    // _getOrCreatePipeline() using these BGLs so all bind groups stay
    // compatible. sceneRT's render pass always carries a Depth32Float
    // attachment, so pipelines targeting it must declare a matching
    // depthStencil state even when they don't test or write depth —
    // write=false + Always is the "depth-transparent" configuration that
    // keeps attachment states compatible (Dawn rejects otherwise).
    // Vertex layout: pos(3f) uv(2f) color(4f) flags(2f) = 11 floats = 44 B.
    auto p = GpuPipelineBuilder(device)
                 .wgsl(QUAD_WGSL)
                 .bgl({ gpuDynUniform(0, wgsl_stage::vert, 64) })
                 .bgl({ gpuTexture(0), gpuSampler(1) })
                 .vertex((uint64_t)FLOATS_PER_VERT * sizeof(float), _quadAttrs())
                 .colorFormat(format)
                 .blend(GpuPipelineBuilder::Blend::Alpha)
                 .depth(false, WGPUCompareFunction_Always)
                 .multisample(sceneSampleCount)
                 .build();
    _pipelines[{ Variant::Canvas, _toRenderState(BlendMode::Alpha).Hash() }] = p.pipeline;
    _uniformBGL = p.bgl(0);
    _texBGL = p.bgl(1);

    // ── Uniform bind group (must come after build so _uniformBGL is valid) ──
    // size = one slot's binding size (64B mat4); the slot is picked per draw
    // via dynamic offset in Render().
    _uniformBG = GpuBindGroupBuilder(device, _uniformBGL).buffer(0, _uniformBuf, 64).build();

    _verts.reserve(static_cast<size_t>(INITIAL_VERTS) * FLOATS_PER_VERT);
    _indices.reserve(static_cast<size_t>(INITIAL_INDICES));
}

bool GPUCanvasPass::_reserve(WGPUBuffer& buffer, uint64_t size, WGPUBufferUsage usage) {
    const uint64_t current = buffer ? wgpuBufferGetSize(buffer) : 0;
    if (size <= current) return false;
    // Releasing is safe even if this frame already recorded the old buffer: the
    // command buffer keeps it alive until it has run.
    if (buffer) wgpuBufferRelease(buffer);
    WGPUBufferDescriptor d{};
    d.size = std::max(size, current * 2);
    d.usage = usage | WGPUBufferUsage_CopyDst;
    buffer = wgpuDeviceCreateBuffer(_device, &d);
    return true;
}

const std::vector<GpuVertexAttr>& GPUCanvasPass::_quadAttrs() {
    static const std::vector<GpuVertexAttr> attrs = {
        { WGPUVertexFormat_Float32x3, 0, 0 },// pos (xyz — see FLOATS_PER_VERT)
        { WGPUVertexFormat_Float32x2, 12, 1 },// uv
        { WGPUVertexFormat_Float32x4, 20, 2 },// color
        { WGPUVertexFormat_Float32x2, 36, 3 },// texIdx(unused), flags
    };
    return attrs;
}

WGPURenderPipeline GPUCanvasPass::_getOrCreatePipeline(Variant v, const RenderState& rs) {
    const size_t rsHash = rs.Hash();
    auto it = _pipelines.find({ v, rsHash });
    if (it != _pipelines.end()) return it->second;

    // Match _init's Canvas/Alpha pipeline in every axis except the varying two.
    auto builder = GpuPipelineBuilder(_device)
                       .wgsl(QUAD_WGSL)
                       .bgl(_uniformBGL)
                       .bgl(_texBGL)
                       .vertex((uint64_t)FLOATS_PER_VERT * sizeof(float), _quadAttrs())
                       .blend(MapBlend(rs.blend));

    switch (v) {
    case Variant::Canvas:
        // Screen-space canvas: same target as WorldCanvas below (sceneRT), but
        // depth-transparent so it renders on top of 3D without any test.
        builder.colorFormat(_sceneFormat).depth(false, WGPUCompareFunction_Always).multisample(_sceneSampleCount);
        break;
    case Variant::WorldCanvas:
        // World-space canvas: depth-tested read-only against sceneRT's depth
        // so 2D sprites are occluded by (but don't occlude) 3D geometry.
        builder.colorFormat(_sceneFormat).depth(false, WGPUCompareFunction_LessEqual).multisample(_sceneSampleCount);
        break;
    case Variant::UI:
        // UIPass runs after PostProcessPass has resolved sceneRT to the
        // swapchain — different color format, no depth, single sample.
        builder.colorFormat(GfxFactory::GetSwapchainFormat());
        break;
    case Variant::Texture:
        builder.colorFormat(WGPUTextureFormat_RGBA8Unorm);
        break;
    }

    WGPURenderPipeline pipe = builder.build().pipeline;
    _pipelines[{ v, rsHash }] = pipe;
    return pipe;
}

CanvasShaders::PassFormat GPUCanvasPass::_passFormat(Variant v) const {
    switch (v) {
    case Variant::Canvas:
        return { _sceneFormat, _sceneSampleCount, true, WGPUCompareFunction_Always };
    case Variant::WorldCanvas:
        return { _sceneFormat, _sceneSampleCount, true, WGPUCompareFunction_LessEqual };
    case Variant::UI:
        return { GfxFactory::GetSwapchainFormat() };
    default:
        return { WGPUTextureFormat_RGBA8Unorm };
    }
}

void GPUCanvasPass::_dropReleasedTextures() {
    for (auto it = _texBGCache.begin(); it != _texBGCache.end();) {
        if (it->first == 0 || GfxFactory::GetWGPUTexture(it->first)) {
            ++it;
            continue;
        }
        wgpuBindGroupRelease(it->second.bg);
        it = _texBGCache.erase(it);
    }
}

RenderState GPUCanvasPass::_toRenderState(BlendMode m) {
    RenderState rs;
    rs.blend = m;
    // Canvas draws don't cull or test depth in the material sense — the
    // variant-specific depth/cull state lives in the pipeline builder switch
    // above, so leave the RenderState fields at their defaults. Only `blend`
    // varies with the per-command state.
    return rs;
}

GpuPipelineBuilder::Blend GPUCanvasPass::MapBlend(BlendMode m) {
    switch (m) {
    case BlendMode::None:
        return GpuPipelineBuilder::Blend::None;
    case BlendMode::Alpha:
        return GpuPipelineBuilder::Blend::Alpha;
    case BlendMode::Additive:
        return GpuPipelineBuilder::Blend::Additive;
    case BlendMode::Multiply:
        return GpuPipelineBuilder::Blend::Multiply;
    case BlendMode::Screen:
        return GpuPipelineBuilder::Blend::Screen;
    case BlendMode::Premultiplied:
        return GpuPipelineBuilder::Blend::Premultiplied;
    case BlendMode::PremultipliedAdditive:
        return GpuPipelineBuilder::Blend::PremultipliedAdditive;
    case BlendMode::PremultipliedMultiply:
        return GpuPipelineBuilder::Blend::PremultipliedMultiply;
    case BlendMode::Erase:
        return GpuPipelineBuilder::Blend::Erase;
    }
    return GpuPipelineBuilder::Blend::Alpha;
}

WGPUBindGroup GPUCanvasPass::_getOrCreateTexBG(uint32_t texID) {
    // The synthetic ID is stable across GfxFactory::UpdateTexture2D resizes,
    // but the WGPUTexture underneath is NOT (WebGPU texture storage is
    // immutable — resize recreates it). Re-resolve the texture every call and
    // rebuild the bind group when it changed, or we'd sample a dead texture
    // (VideoPlayer's 1x1 placeholder → first-frame resize).
    WGPUTexture rawTex = (texID == 0) ? _whiteTex : GfxFactory::GetWGPUTexture(texID);
    if (!rawTex) rawTex = _whiteTex;

    auto it = _texBGCache.find(texID);
    if (it != _texBGCache.end()) {
        if (it->second.tex == rawTex) return it->second.bg;
        wgpuBindGroupRelease(it->second.bg);
        _texBGCache.erase(it);
    }

    // Filter per texture, like GL's per-object glTexParameteri (texID 0 is the
    // 1x1 white sentinel — filter is irrelevant, use linear).
    WGPUSampler samp = (texID != 0 && GfxFactory::GetTextureFilter(texID) == TextureFilter::Nearest) ? _samplerNearest
                                                                                                     : _samplerLinear;
    WGPUBindGroup bg = GpuBindGroupBuilder(_device, _texBGL).texture(0, rawTex).sampler(1, samp).build();
    _texBGCache[texID] = { bg, rawTex };
    return bg;
}

void GPUCanvasPass::Render(
    CommandEncoder* enc,
    const Output& output,
    const glm::mat4& viewProj,
    const std::vector<BatchDrawCommand>& commands,
    CanvasShaders& shaders,
    bool depthTest,
    bool toSwapchain,
    uint32_t sceneSampleCount
) {
    // Lazy init: wait until GfxFactory has a live device
    if (!_uniformBGL) {
        WGPUDevice dev = GfxFactory::GetWebGPUDevice();
        WGPUQueue q = GfxFactory::GetWebGPUQueue();
        if (!dev) return;
        _init(dev, q, WGPUTextureFormat_RGBA16Float, sceneSampleCount);// sceneRT's HDR format
    }

    // GL-convention projections put NDC z in [-1,1]; WebGPU clips outside
    // [0,1]. A 2D-preset ortho camera (near=-100, far=1000) lands z=0 sprites
    // at ndc z≈-0.82 — visible under GL, clipped entirely under WebGPU. Remap
    // z for the variants that don't depth-test; the depth-tested variant must
    // stay in the same convention as the 3D passes that wrote sceneRT's depth.
    glm::mat4 vp = depthTest ? viewProj : GpuProjectionZ01() * viewProj;

    if (commands.empty()) return;
    _dropReleasedTextures();

    // ── Build CPU vertex/index staging and the list of steps ───────────────
    // Triangles split on either axis change (texture, blend) so pipeline /
    // bind-group binds can stay contiguous during the record loop.
    struct Step {
        uint32_t texID = 0;
        BlendMode blend = BlendMode::None;
        uint32_t idxOffset = 0;
        uint32_t idxCount = 0;
        const CanvasTarget* target = nullptr;// go on with this one
        const CanvasShaderDraw* shader = nullptr;
        uint32_t block = 0;// where its data starts in _blocks
    };
    std::vector<Step> steps;

    _verts.clear();
    _indices.clear();
    _blocks.clear();

    int vertOff = 0;
    uint32_t idxOff = 0;

    for (const auto& cmd : commands) {
        if (cmd.target || cmd.shader) {
            Step& step = steps.emplace_back();
            step.target = cmd.target.get();
            step.shader = cmd.shader.get();
            step.blend = cmd.blendMode;
            step.block = static_cast<uint32_t>(_blocks.size());
            if (step.shader) shaders.StageBlocks(*step.shader, _blocks);
            if (step.target && step.target->textureID) {
                const glm::vec2 end = step.target->origin + step.target->extent;
                const glm::mat4 projection =
                    GpuProjectionZ01()
                    * glm::ortho(step.target->origin.x, end.x, end.y, step.target->origin.y, -1.0f, 1.0f);
                _blocks.resize(_blocks.size() + UNIFORM_SLOT_STRIDE);
                std::memcpy(_blocks.data() + step.block, glm::value_ptr(projection), 64);
            }
            continue;
        }
        if (steps.empty() || steps.back().target || steps.back().shader || cmd.textureID != steps.back().texID
            || cmd.blendMode != steps.back().blend) {
            steps.push_back({ .texID = cmd.textureID, .blend = cmd.blendMode, .idxOffset = idxOff });
        }

        // flags: 1=solid color (no texture), 0=textured
        const float flags = (cmd.textureID == 0) ? 1.0f : 0.0f;

        for (const auto& bv : cmd.vertices) {
            _verts.push_back(bv.position.x);
            _verts.push_back(bv.position.y);
            _verts.push_back(bv.position.z);
            _verts.push_back(bv.uv.x);
            _verts.push_back(bv.uv.y);
            _verts.push_back(bv.color.r);
            _verts.push_back(bv.color.g);
            _verts.push_back(bv.color.b);
            _verts.push_back(bv.color.a);
            _verts.push_back(0.0f);// texIdx slot (unused — single-tex batching)
            _verts.push_back(flags);
        }
        for (uint32_t idx : cmd.indices)
            _indices.push_back(idx + static_cast<uint32_t>(vertOff));

        steps.back().idxCount += static_cast<uint32_t>(cmd.indices.size());
        vertOff += static_cast<int>(cmd.vertices.size());
        idxOff += static_cast<uint32_t>(cmd.indices.size());
    }

    // ── Upload into this variant's own slot/buffers ────────────────────────
    // wgpuQueueWriteBuffer applies at submit time (not record time), so each
    // of the three per-frame invocations must write disjoint destinations —
    // otherwise the last writer's matrix AND geometry replace everyone's.
    const uint32_t slot = toSwapchain ? 2u : depthTest ? 1u : 0u;
    const uint32_t uniformOff = slot * UNIFORM_SLOT_STRIDE;
    wgpuQueueWriteBuffer(_queue, _uniformBuf, uniformOff, glm::value_ptr(vp), 64);
    _reserve(_vertexBufs[slot], _verts.size() * sizeof(float), WGPUBufferUsage_Vertex);
    _reserve(_indexBufs[slot], _indices.size() * sizeof(uint32_t), WGPUBufferUsage_Index);
    wgpuQueueWriteBuffer(_queue, _vertexBufs[slot], 0, _verts.data(), _verts.size() * sizeof(float));
    wgpuQueueWriteBuffer(_queue, _indexBufs[slot], 0, _indices.data(), _indices.size() * sizeof(uint32_t));
    if (!_blocks.empty()) {
        if (_reserve(_blockBufs[slot], _blocks.size(), WGPUBufferUsage_Uniform)) {
            if (_blockBGs[slot]) wgpuBindGroupRelease(_blockBGs[slot]);
            _blockBGs[slot] = GpuBindGroupBuilder(_device, _uniformBGL).buffer(0, _blockBufs[slot], 64).build();
        }
        wgpuQueueWriteBuffer(_queue, _blockBufs[slot], 0, _blocks.data(), _blocks.size());
    }

    // ── Record ─────────────────────────────────────────────────────────────
    auto* gpuEnc = static_cast<GPUCommandEncoder*>(enc);
    const Variant passVariant = toSwapchain ? Variant::UI : depthTest ? Variant::WorldCanvas : Variant::Canvas;

    Variant variant = passVariant;
    WGPUBindGroup projectionBG = _uniformBG;
    uint32_t projectionOff = uniformOff;
    WGPURenderPassEncoder pass = nullptr;
    bool isInTexture = false;
    bool isReadyForTriangles = false;
    WGPURenderPipeline curPipeline = nullptr;

    auto close = [&] {
        if (pass && isInTexture) {
            wgpuRenderPassEncoderEnd(pass);
            wgpuRenderPassEncoderRelease(pass);
        } else if (pass) {
            output.close();
        }
        pass = nullptr;
        isReadyForTriangles = false;
    };

    for (const auto& step : steps) {
        if (step.target) {
            close();
            isInTexture = step.target->textureID != 0;
            variant = isInTexture ? Variant::Texture : passVariant;
            projectionBG = isInTexture ? _blockBGs[slot] : _uniformBG;
            projectionOff = isInTexture ? step.block : uniformOff;
            WGPUTexture texture = isInTexture ? GfxFactory::GetWGPUTexture(step.target->textureID) : nullptr;
            if (!texture) continue;

            WGPUTextureView view = wgpuTextureCreateView(texture, nullptr);
            WGPURenderPassColorAttachment ca{};
            ca.depthSlice = WGPU_DEPTH_SLICE_UNDEFINED;
            ca.view = view;
            ca.loadOp = step.target->clear ? WGPULoadOp_Clear : WGPULoadOp_Load;
            ca.storeOp = WGPUStoreOp_Store;
            const glm::vec4& c = step.target->clearColor;
            ca.clearValue = { c.r, c.g, c.b, c.a };
            WGPURenderPassDescriptor desc{};
            desc.colorAttachmentCount = 1;
            desc.colorAttachments = &ca;
            pass = wgpuCommandEncoderBeginRenderPass(gpuEnc->encoder, &desc);
            const glm::ivec2& size = step.target->size;
            wgpuRenderPassEncoderSetViewport(
                pass, 0.0f, 0.0f, static_cast<float>(size.x), static_cast<float>(size.y), 0.0f, 1.0f
            );
            wgpuTextureViewRelease(view);
            continue;
        }

        // The pass on the caller's target opens only when something is drawn on it.
        if (!pass && !isInTexture && output.open()) pass = gpuEnc->pass;
        if (!pass) continue;

        if (step.shader) {
            shaders.Record(pass, _passFormat(variant), *step.shader, step.blend, _blockBufs[slot], step.block);
            isReadyForTriangles = false;
            continue;
        }

        if (step.idxCount == 0) continue;
        if (!isReadyForTriangles) {
            wgpuRenderPassEncoderSetBindGroup(pass, 0, projectionBG, 1, &projectionOff);
            wgpuRenderPassEncoderSetVertexBuffer(pass, 0, _vertexBufs[slot], 0, WGPU_WHOLE_SIZE);
            wgpuRenderPassEncoderSetIndexBuffer(pass, _indexBufs[slot], WGPUIndexFormat_Uint32, 0, WGPU_WHOLE_SIZE);
            isReadyForTriangles = true;
            curPipeline = nullptr;
        }
        WGPURenderPipeline pipe = _getOrCreatePipeline(variant, _toRenderState(step.blend));
        if (pipe != curPipeline) {
            wgpuRenderPassEncoderSetPipeline(pass, pipe);
            curPipeline = pipe;
        }
        WGPUBindGroup texBG = _getOrCreateTexBG(step.texID);
        wgpuRenderPassEncoderSetBindGroup(pass, 1, texBG, 0, nullptr);
        wgpuRenderPassEncoderDrawIndexed(pass, step.idxCount, 1, step.idxOffset, 0, 0);
    }
    close();
}
#endif// AE_USE_WEBGPU && __EMSCRIPTEN__
