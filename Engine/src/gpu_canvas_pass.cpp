#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
#include "gpu_canvas_pass.hpp"
#include "gfx_factory.hpp"
#include "gpu_pipeline.hpp"
#include <algorithm>
#include <cstring>
#include <glm/gtc/matrix_transform.hpp>
#include <glm/gtc/type_ptr.hpp>
#include <unordered_set>
#include <utility>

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
    for (WGPUTexture texture : { _whiteTex, _screenSamples, _screenDepth, _screenBehind })
        if (texture) wgpuTextureRelease(texture);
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

    // ── First pipeline ─────────────────────────────────────────────────────
    // Made here to have _uniformBGL and _texBGL; the others are made on demand with
    // the same layouts, so that all bind groups fit.
    // Vertex layout: pos(3f) uv(2f) color(4f) flags(2f) = 11 floats = 44 B.
    _getOrCreatePipeline({ format, sceneSampleCount, WGPUTextureFormat_Depth32Float }, BlendMode::Alpha);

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

WGPURenderPipeline GPUCanvasPass::_getOrCreatePipeline(
    const CanvasShaders::PassFormat& format, BlendMode blend, CanvasMaskStep maskStep
) {
    const bool isDrawing = maskStep == CanvasMaskStep::Draw;
    if (!isDrawing) blend = BlendMode::None;
    const uint64_t key = static_cast<uint64_t>(format.color) << 32u | static_cast<uint64_t>(format.samples) << 24u
                         | static_cast<uint64_t>(format.depth) << 14u | static_cast<uint64_t>(maskStep) << 12u
                         | static_cast<uint64_t>(format.depthCompare) << 8u | static_cast<uint64_t>(blend);
    auto it = _pipelines.find(key);
    if (it != _pipelines.end()) return it->second;

    // The layouts come from the pipeline that _init makes.
    auto builder = GpuPipelineBuilder(_device).wgsl(QUAD_WGSL);
    if (_uniformBGL) {
        builder.bgl(_uniformBGL).bgl(_texBGL);
    } else {
        builder.bgl({ gpuDynUniform(0, wgsl_stage::vert, 64) }).bgl({ gpuTexture(0), gpuSampler(1) });
    }
    builder.vertex(static_cast<uint64_t>(FLOATS_PER_VERT) * sizeof(float), _quadAttrs())
        .colorFormat(format.color)
        .blend(MapBlend(blend))
        .multisample(format.samples);
    if (format.depth) builder.depth(false, format.depthCompare);
    if (format.HasStencil()) {
        WGPUStencilFaceState stencil{};
        stencil.compare = maskStep == CanvasMaskStep::Restore ? WGPUCompareFunction_Less : WGPUCompareFunction_Equal;
        stencil.passOp = isDrawing                            ? WGPUStencilOperation_Keep
                         : maskStep == CanvasMaskStep::Add    ? WGPUStencilOperation_IncrementClamp
                         : maskStep == CanvasMaskStep::Remove ? WGPUStencilOperation_DecrementClamp
                                                              : WGPUStencilOperation_Replace;
        builder.stencil(format.depth, stencil);
    }
    if (!isDrawing) builder.noColor();
    const GpuPipeline built = builder.build();
    if (!_uniformBGL) {
        _uniformBGL = built.bgl(0);
        _texBGL = built.bgl(1);
    }
    return _pipelines[key] = built.pipeline;
}

void GPUCanvasPass::_reserveTexture(WGPUTexture& texture, const WGPUTextureDescriptor& desc) {
    if (texture) {
        if (wgpuTextureGetWidth(texture) == desc.size.width && wgpuTextureGetHeight(texture) == desc.size.height
            && wgpuTextureGetSampleCount(texture) == desc.sampleCount) {
            return;
        }
        wgpuTextureRelease(texture);
    }
    texture = wgpuDeviceCreateTexture(_device, &desc);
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
    case BlendMode::Min:
        return GpuPipelineBuilder::Blend::Min;
    case BlendMode::Max:
        return GpuPipelineBuilder::Blend::Max;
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
    shaders.DropOldGroups();

    // ── Build CPU vertex/index staging and the list of steps ───────────────
    // Triangles split on either axis change (texture, blend) so pipeline /
    // bind-group binds can stay contiguous during the record loop.
    struct Step {
        uint32_t texID = 0;
        BlendMode blend = BlendMode::None;
        uint32_t idxOffset = 0;
        uint32_t idxCount = 0;
        const CanvasTarget* target = nullptr;// go on with this one
        const CanvasCopy* copy = nullptr;
        const CanvasShaderDraw* shader = nullptr;
        uint32_t block = 0;// where its data starts in _blocks
        CanvasMaskState mask;
    };
    std::vector<Step> steps;

    _verts.clear();
    _indices.clear();
    _blocks.clear();

    int vertOff = 0;
    uint32_t idxOff = 0;

    auto pushVertex = [&](const glm::vec3& position, const glm::vec2& uv, const glm::vec4& color, float flags) {
        // The one before the last is the texture slot, which is not used here.
        _verts.insert(
            _verts.end(),
            { position.x, position.y, position.z, uv.x, uv.y, color.r, color.g, color.b, color.a, 0.0f, flags }
        );
    };
    // Two triangles over everything that is drawn on, with part of a texture; for
    // that, the projection at `plainBlock` changes nothing. Returns its first index.
    auto pushCover = [&](const glm::vec2& uvMin, const glm::vec2& uvMax) {
        const uint32_t first = idxOff;
        for (uint32_t i : { 0u, 1u, 2u, 0u, 2u, 3u })
            _indices.push_back(static_cast<uint32_t>(vertOff) + i);
        const glm::vec4 white(1.0f);
        pushVertex({ -1.0f, 1.0f, 0.0f }, uvMin, white, 0.0f);
        pushVertex({ 1.0f, 1.0f, 0.0f }, { uvMax.x, uvMin.y }, white, 0.0f);
        pushVertex({ 1.0f, -1.0f, 0.0f }, uvMax, white, 0.0f);
        pushVertex({ -1.0f, -1.0f, 0.0f }, { uvMin.x, uvMax.y }, white, 0.0f);
        vertOff += 4;
        idxOff += 6;
        return first;
    };
    constexpr uint32_t plainBlock = 0;
    uint32_t behindIndex = 0;
    const glm::ivec2 screenSize = output.screen ? glm::ivec2(
                                                      static_cast<int>(wgpuTextureGetWidth(output.screen)),
                                                      static_cast<int>(wgpuTextureGetHeight(output.screen))
                                                  )
                                                : glm::ivec2(0);
    if (output.screen) {
        const glm::mat4 unchanged(1.0f);
        _blocks.resize(UNIFORM_SLOT_STRIDE);
        std::memcpy(_blocks.data(), glm::value_ptr(unchanged), 64);
        if (output.screenSamples > 1) behindIndex = pushCover({ 0.0f, 0.0f }, { 1.0f, 1.0f });
    }

    // What is drawn on with a depth buffer somewhere in the list has one throughout:
    // by texture, 0 for the output.
    std::unordered_set<uint32_t> withDepth;
    uint32_t drawnOn = 0;

    for (const auto& cmd : commands) {
        if (cmd.copy) {
            Step& step = steps.emplace_back();
            step.copy = cmd.copy.get();
            // The swapchain has another format than textures, so it is drawn into the copy.
            if (drawnOn == 0 && output.screen) {
                const glm::ivec2 from = glm::max(step.copy->origin, glm::ivec2(0));
                const glm::ivec2 end = glm::min(step.copy->origin + step.copy->size, screenSize);
                const glm::vec2 whole(screenSize);
                step.idxOffset = pushCover(glm::vec2(from) / whole, glm::vec2(end) / whole);
            }
            continue;
        }
        if (cmd.target) drawnOn = cmd.target->textureID;
        if ((cmd.shader && cmd.shader->flags & DRAW_TEST_DEPTH) || cmd.mask != CanvasMaskState{})
            withDepth.insert(drawnOn);
        if (cmd.target || cmd.shader) {
            Step& step = steps.emplace_back();
            step.target = cmd.target.get();
            step.shader = cmd.shader.get();
            step.blend = cmd.blendMode;
            step.mask = cmd.mask;
            step.block = static_cast<uint32_t>(_blocks.size());
            if (step.shader) step.block = shaders.StageBlocks(*step.shader, _blocks);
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
        if (steps.empty() || steps.back().target || steps.back().copy || steps.back().shader
            || cmd.textureID != steps.back().texID || cmd.blendMode != steps.back().blend
            || cmd.mask != steps.back().mask) {
            steps.push_back({ .texID = cmd.textureID, .blend = cmd.blendMode, .idxOffset = idxOff, .mask = cmd.mask });
        }

        // flags: 1=solid color (no texture), 0=textured
        const float flags = (cmd.textureID == 0) ? 1.0f : 0.0f;

        for (const auto& bv : cmd.vertices)
            pushVertex(bv.position, bv.uv, bv.color, flags);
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
    constexpr WGPUTextureFormat ownDepth = WGPUTextureFormat_Depth24PlusStencil8;
    CanvasShaders::PassFormat outputFormat{ _sceneFormat, _sceneSampleCount, WGPUTextureFormat_Depth32Float };
    // World-space canvas: behind what the 3D passes drew in front of it.
    if (depthTest) outputFormat.depthCompare = WGPUCompareFunction_LessEqual;
    if (output.screen) {
        outputFormat = { .color = GfxFactory::GetSwapchainFormat(),
                         .samples = output.screenSamples,
                         .depth = withDepth.contains(0) ? ownDepth : WGPUTextureFormat_Undefined };
    }

    CanvasShaders::PassFormat format = outputFormat;
    const CanvasTarget* target = nullptr;// a texture, or the output
    WGPUBindGroup projectionBG = _uniformBG;
    uint32_t projectionOff = uniformOff;
    WGPURenderPassEncoder pass = nullptr;
    bool isScreenNew = true;
    bool isReadyForTriangles = false;
    WGPURenderPipeline curPipeline = nullptr;
    uint32_t maskReference = 0;// a new pass starts with this

    auto useTriangles = [&](WGPUBindGroup projection, uint32_t offset) {
        wgpuRenderPassEncoderSetBindGroup(pass, 0, projection, 1, &offset);
        wgpuRenderPassEncoderSetVertexBuffer(pass, 0, _vertexBufs[slot], 0, WGPU_WHOLE_SIZE);
        wgpuRenderPassEncoderSetIndexBuffer(pass, _indexBufs[slot], WGPUIndexFormat_Uint32, 0, WGPU_WHOLE_SIZE);
    };
    // Draws one texture over everything; see pushCover.
    auto drawCover = [&](const CanvasShaders::PassFormat& on, WGPUTexture texture, uint32_t firstIndex) {
        useTriangles(_blockBGs[slot], plainBlock);
        wgpuRenderPassEncoderSetPipeline(pass, _getOrCreatePipeline(on, BlendMode::None));
        WGPUBindGroup group =
            GpuBindGroupBuilder(_device, _texBGL).texture(0, texture).sampler(1, _samplerNearest).build();
        wgpuRenderPassEncoderSetBindGroup(pass, 1, group, 0, nullptr);
        wgpuBindGroupRelease(group);
        wgpuRenderPassEncoderDrawIndexed(pass, 6, 1, firstIndex, 0, 0);
    };
    // Opens a pass that draws on `color`, through `samples` if there are any.
    auto begin =
        [&](WGPUTexture color, WGPUTexture samples, WGPUTexture depth, bool clearDepth, const glm::vec4* clear) {
            WGPUTextureView view = wgpuTextureCreateView(color, nullptr);
            WGPUTextureView samplesView = samples ? wgpuTextureCreateView(samples, nullptr) : nullptr;
            WGPUTextureView depthView = depth ? wgpuTextureCreateView(depth, nullptr) : nullptr;
            WGPURenderPassColorAttachment ca{};
            ca.depthSlice = WGPU_DEPTH_SLICE_UNDEFINED;
            ca.view = samples ? samplesView : view;
            ca.resolveTarget = samples ? view : nullptr;
            ca.loadOp = clear ? WGPULoadOp_Clear : WGPULoadOp_Load;
            ca.storeOp = WGPUStoreOp_Store;
            if (clear) ca.clearValue = { clear->r, clear->g, clear->b, clear->a };
            WGPURenderPassDepthStencilAttachment da{};
            da.view = depthView;
            da.depthLoadOp = clearDepth ? WGPULoadOp_Clear : WGPULoadOp_Load;
            da.depthStoreOp = WGPUStoreOp_Store;
            da.depthClearValue = 1.0f;
            da.stencilLoadOp = da.depthLoadOp;
            da.stencilStoreOp = WGPUStoreOp_Store;
            WGPURenderPassDescriptor desc{};
            desc.colorAttachmentCount = 1;
            desc.colorAttachments = &ca;
            desc.depthStencilAttachment = depth ? &da : nullptr;
            pass = wgpuCommandEncoderBeginRenderPass(gpuEnc->encoder, &desc);
            for (WGPUTextureView v : { view, samplesView, depthView })
                if (v) wgpuTextureViewRelease(v);
        };
    auto end = [&] {
        wgpuRenderPassEncoderEnd(pass);
        wgpuRenderPassEncoderRelease(pass);
        pass = nullptr;
    };
    auto close = [&] {
        if (pass && (target || output.screen)) {
            end();
        } else if (pass) {
            output.close();
        }
        pass = nullptr;
        isReadyForTriangles = false;
        maskReference = 0;
        shaders.ForgetRecorded();
    };
    auto openScreen = [&] {
        WGPUTextureDescriptor desc{};
        desc.size = { static_cast<uint32_t>(screenSize.x), static_cast<uint32_t>(screenSize.y), 1 };
        desc.dimension = WGPUTextureDimension_2D;
        desc.mipLevelCount = 1;
        desc.sampleCount = outputFormat.samples;
        desc.usage = WGPUTextureUsage_RenderAttachment;
        if (outputFormat.depth) {
            desc.format = ownDepth;
            _reserveTexture(_screenDepth, desc);
        }
        WGPUTexture depth = outputFormat.depth ? _screenDepth : nullptr;
        const bool isNew = std::exchange(isScreenNew, false);
        if (outputFormat.samples == 1) {
            begin(output.screen, nullptr, depth, isNew, nullptr);
            return;
        }
        desc.format = outputFormat.color;
        _reserveTexture(_screenSamples, desc);
        if (!isNew) {
            begin(output.screen, _screenSamples, depth, false, nullptr);
            return;
        }
        // The samples start out as what is on the screen. That cannot be read while it
        // is what they are resolved to.
        desc.sampleCount = 1;
        desc.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst;
        _reserveTexture(_screenBehind, desc);
        WGPUTexelCopyTextureInfo from{};
        from.texture = output.screen;
        from.aspect = WGPUTextureAspect_All;
        WGPUTexelCopyTextureInfo to = from;
        to.texture = _screenBehind;
        wgpuCommandEncoderCopyTextureToTexture(gpuEnc->encoder, &from, &to, &desc.size);
        const glm::vec4 nothing(0.0f);
        begin(output.screen, _screenSamples, depth, true, &nothing);
        drawCover(outputFormat, _screenBehind, behindIndex);
    };
    auto copyInto = [&](const CanvasCopy& copy, uint32_t firstIndex) {
        close();
        WGPUTexture into = GfxFactory::GetWGPUTexture(copy.textureID);
        WGPUTexture source = target ? GfxFactory::GetWGPUTexture(target->textureID) : output.screen;
        if (!into || into == source) return;
        const glm::ivec2 whole = target ? target->size : screenSize;
        const glm::ivec2 from = glm::max(copy.origin, glm::ivec2(0));
        const glm::ivec2 size = glm::min(copy.origin + copy.size, whole) - from;
        const glm::ivec2 to = from - copy.origin;
        const bool isEmpty = !source || size.x <= 0 || size.y <= 0;
        const glm::vec4 nothing(0.0f);
        if (isEmpty || size != copy.size || !target) {
            begin(into, nullptr, nullptr, false, &nothing);
            if (!isEmpty && !target) {
                const glm::vec2 corner(to);
                const glm::vec2 extent(size);
                wgpuRenderPassEncoderSetViewport(pass, corner.x, corner.y, extent.x, extent.y, 0.0f, 1.0f);
                drawCover({}, source, firstIndex);
            }
            end();
        }
        if (isEmpty || !target) return;
        WGPUTexelCopyTextureInfo src{};
        src.texture = source;
        src.origin = { static_cast<uint32_t>(from.x), static_cast<uint32_t>(from.y), 0 };
        src.aspect = WGPUTextureAspect_All;
        WGPUTexelCopyTextureInfo dst{};
        dst.texture = into;
        dst.origin = { static_cast<uint32_t>(to.x), static_cast<uint32_t>(to.y), 0 };
        dst.aspect = WGPUTextureAspect_All;
        const WGPUExtent3D extent = { static_cast<uint32_t>(size.x), static_cast<uint32_t>(size.y), 1 };
        wgpuCommandEncoderCopyTextureToTexture(gpuEnc->encoder, &src, &dst, &extent);
    };

    bool isCleared = false;// the target, since it was turned to
    auto openTexture = [&] {
        const TextureHandle id(target->textureID);
        if (!GfxFactory::GetWGPUTexture(id)) return;
        const bool clear = target->clear && !isCleared;
        isCleared = true;
        if (clear) GfxFactory::ForgetCanvasDepth(id);
        const auto on = GfxFactory::GetCanvasAttachments(id, format.depth != WGPUTextureFormat_Undefined);
        begin(on.texture, on.multisampled, on.depth, on.clearDepth, clear ? &target->clearColor : nullptr);
        const glm::vec2 size(target->size);
        wgpuRenderPassEncoderSetViewport(pass, 0.0f, 0.0f, size.x, size.y, 0.0f, 1.0f);
    };

    for (const auto& step : steps) {
        if (step.target) {
            close();
            target = step.target->textureID ? step.target : nullptr;
            projectionBG = target ? _blockBGs[slot] : _uniformBG;
            projectionOff = target ? step.block : uniformOff;
            format = outputFormat;
            if (!target) continue;
            const uint32_t id = target->textureID;
            format = { .samples = GfxFactory::GetCanvasAttachments(TextureHandle(id), false).samples,
                       .depth = withDepth.contains(id) ? ownDepth : WGPUTextureFormat_Undefined };
            isCleared = false;
            openTexture();// even if nothing is drawn: it may have to be cleared
            continue;
        }
        if (step.copy) {
            copyInto(*step.copy, step.idxOffset);
            continue;
        }

        if (!pass) {
            if (target) {
                openTexture();
            } else if (output.screen) {
                // Opened only when something is drawn on it.
                openScreen();
            } else if (output.open && output.open()) {
                pass = gpuEnc->pass;
            }
        }
        if (!pass) continue;

        if (format.HasStencil()) {
            if (step.mask.reference != std::exchange(maskReference, step.mask.reference))
                wgpuRenderPassEncoderSetStencilReference(pass, maskReference);
        } else if (step.mask.step != CanvasMaskStep::Draw) {
            continue;// the 3D scene has no masks
        }

        if (step.shader) {
            shaders.Record(pass, format, *step.shader, step.blend, _blockBufs[slot], step.block);
            isReadyForTriangles = false;
            continue;
        }

        if (step.idxCount == 0) continue;
        if (!isReadyForTriangles) {
            useTriangles(projectionBG, projectionOff);
            isReadyForTriangles = true;
            curPipeline = nullptr;
            shaders.ForgetRecorded();
        }
        WGPURenderPipeline pipe = _getOrCreatePipeline(format, step.blend, step.mask.step);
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
