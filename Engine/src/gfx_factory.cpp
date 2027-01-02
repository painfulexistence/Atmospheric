#include "gfx_factory.hpp"
#include "console_subsystem.hpp"
#include "gl_buffer.hpp"
#include "gl_render_target.hpp"
#include "globals.hpp"// glad / GLES3
#include <algorithm>
#include <array>
#include <utility>
#include <vector>

#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
#include "gpu_buffer.hpp"
#include "gpu_render_target.hpp"
#include <emscripten.h>
#include <webgpu/webgpu.h>
#endif

// ── Static member definitions ────────────────────────────────────────────────
GfxBackend GfxFactory::_backend = GfxBackend::OpenGL;
std::unordered_map<uint32_t, GfxFactory::Framebuffer> GfxFactory::_framebuffers;
TextureCompressionFormat GfxFactory::_compressionFormat = TextureCompressionFormat::None;

#if defined(__EMSCRIPTEN__) && defined(AE_USE_WEBGPU)
WGPUDevice GfxFactory::_wgpuDevice = nullptr;
WGPUQueue GfxFactory::_wgpuQueue = nullptr;
WGPUSurface GfxFactory::_surface = nullptr;
WGPUTextureFormat GfxFactory::_swapchainFormat = WGPUTextureFormat_BGRA8Unorm;
std::unordered_map<uint32_t, GfxFactory::GpuTexEntry> GfxFactory::_gpuTextures;
uint32_t GfxFactory::_nextTexID = 1;
#elif !defined(__EMSCRIPTEN__)
SDL_Window* GfxFactory::_sdlWindow = nullptr;
#endif

// ── Init ─────────────────────────────────────────────────────────────────────
#ifdef __EMSCRIPTEN__

void GfxFactory::Init() {
#if defined(AE_USE_WEBGPU)
    // ── Create instance ───────────────────────────────────────────────────────
    WGPUInstanceFeatureName requiredFeatures[] = { WGPUInstanceFeatureName_TimedWaitAny };
    WGPUInstanceLimits instLimits{};
    instLimits.timedWaitAnyMaxCount = 1;
    WGPUInstanceDescriptor instDesc{};
    instDesc.requiredFeatureCount = 1;
    instDesc.requiredFeatures = requiredFeatures;
    instDesc.requiredLimits = &instLimits;
    WGPUInstance inst = wgpuCreateInstance(&instDesc);
    if (!inst) {
        ConsoleSubsystem::Get()->Warn("[GfxFactory] wgpuCreateInstance failed. Falling back to WebGL 2.");
        _backend = GfxBackend::OpenGL;
        return;
    }

    // ── Request adapter (Future API — requires -sASYNCIFY=1) ─────────────────
    WGPURequestAdapterOptions adapterOpts{};
    adapterOpts.powerPreference = WGPUPowerPreference_HighPerformance;

    WGPUAdapter adapter = nullptr;
    WGPURequestAdapterCallbackInfo adapterCbInfo{};
    adapterCbInfo.mode = WGPUCallbackMode_WaitAnyOnly;
    adapterCbInfo.callback = [](WGPURequestAdapterStatus status, WGPUAdapter a, WGPUStringView, void* ud1, void*) {
        if (status == WGPURequestAdapterStatus_Success) *static_cast<WGPUAdapter*>(ud1) = a;
    };
    adapterCbInfo.userdata1 = &adapter;

    WGPUFutureWaitInfo adapterWait{};
    adapterWait.future = wgpuInstanceRequestAdapter(inst, &adapterOpts, adapterCbInfo);
    wgpuInstanceWaitAny(inst, 1, &adapterWait, UINT64_MAX);

    if (!adapter) {
        ConsoleSubsystem::Get()->Warn("[GfxFactory] No WebGPU adapter. Falling back to WebGL 2.");
        wgpuInstanceRelease(inst);
        _backend = GfxBackend::OpenGL;
        return;
    }

    // ── Negotiate block-compressed texture support ───────────────────────────
    // Query (not just hope for) BC/ETC2/ASTC before requesting the device —
    // wgpuAdapterHasFeature reflects what the adapter can actually grant.
    // Preference order: BC (most common on desktop browsers) > ETC2 > ASTC.
    std::vector<WGPUFeatureName> deviceFeatures;
    TextureCompressionFormat negotiatedCompression = TextureCompressionFormat::None;
    if (wgpuAdapterHasFeature(adapter, WGPUFeatureName_TextureCompressionBC)) {
        deviceFeatures.push_back(WGPUFeatureName_TextureCompressionBC);
        negotiatedCompression = TextureCompressionFormat::BC7;
    } else if (wgpuAdapterHasFeature(adapter, WGPUFeatureName_TextureCompressionETC2)) {
        deviceFeatures.push_back(WGPUFeatureName_TextureCompressionETC2);
        negotiatedCompression = TextureCompressionFormat::ETC2;
    } else if (wgpuAdapterHasFeature(adapter, WGPUFeatureName_TextureCompressionASTC)) {
        deviceFeatures.push_back(WGPUFeatureName_TextureCompressionASTC);
        negotiatedCompression = TextureCompressionFormat::ASTC4x4;
    }

    // Data kept in 32-bit float textures can then be filtered like any other.
    if (wgpuAdapterHasFeature(adapter, WGPUFeatureName_Float32Filterable)) {
        deviceFeatures.push_back(WGPUFeatureName_Float32Filterable);
    }

    // ── Request device ────────────────────────────────────────────────────────
    WGPUDevice device = nullptr;
    WGPURequestDeviceCallbackInfo deviceCbInfo{};
    deviceCbInfo.mode = WGPUCallbackMode_WaitAnyOnly;
    deviceCbInfo.callback = [](WGPURequestDeviceStatus status, WGPUDevice d, WGPUStringView, void* ud1, void*) {
        if (status == WGPURequestDeviceStatus_Success) *static_cast<WGPUDevice*>(ud1) = d;
    };
    deviceCbInfo.userdata1 = &device;

    WGPUDeviceDescriptor deviceDesc{};
    deviceDesc.requiredFeatureCount = deviceFeatures.size();
    deviceDesc.requiredFeatures = deviceFeatures.empty() ? nullptr : deviceFeatures.data();
    WGPUFutureWaitInfo deviceWait{};
    deviceWait.future = wgpuAdapterRequestDevice(adapter, &deviceDesc, deviceCbInfo);
    wgpuInstanceWaitAny(inst, 1, &deviceWait, UINT64_MAX);
    wgpuAdapterRelease(adapter);

    if (!device) {
        ConsoleSubsystem::Get()->Warn("[GfxFactory] WebGPU device creation failed. Falling back to WebGL 2.");
        wgpuInstanceRelease(inst);
        _backend = GfxBackend::OpenGL;
        return;
    }

    ConsoleSubsystem::Get()->Info("[GfxFactory] WebGPU adapter and device acquired.");
    _backend = GfxBackend::WebGPU;
    _wgpuDevice = device;
    _wgpuQueue = wgpuDeviceGetQueue(device);
    // Device creation can silently grant fewer features than requested — only
    // trust what wgpuDeviceHasFeature reports back, not what we asked for.
    if (negotiatedCompression != TextureCompressionFormat::None && !wgpuDeviceHasFeature(device, deviceFeatures[0])) {
        ConsoleSubsystem::Get()->Warn("[GfxFactory] Device did not grant requested texture compression feature.");
        negotiatedCompression = TextureCompressionFormat::None;
    }
    _compressionFormat = negotiatedCompression;
    const char* compressionName = negotiatedCompression == TextureCompressionFormat::BC7    ? "BC7"
                                  : negotiatedCompression == TextureCompressionFormat::ETC2 ? "ETC2"
                                  : negotiatedCompression == TextureCompressionFormat::ASTC4x4
                                      ? "ASTC4x4"
                                      : "none (RGBA32 fallback)";
    ConsoleSubsystem::Get()->Info(std::string("[GfxFactory] Texture compression: ") + compressionName);

    // ── Create surface ────────────────────────────────────────────────────────
    WGPUEmscriptenSurfaceSourceCanvasHTMLSelector canvasDesc{};
    canvasDesc.chain.sType = WGPUSType_EmscriptenSurfaceSourceCanvasHTMLSelector;
    canvasDesc.selector = { "#canvas", WGPU_STRLEN };
    WGPUSurfaceDescriptor surfDesc{};
    surfDesc.nextInChain = reinterpret_cast<WGPUChainedStruct*>(&canvasDesc);
    _surface = wgpuInstanceCreateSurface(inst, &surfDesc);
    // Deliberately keep the instance alive (leaked for the app lifetime):
    // emdawnwebgpu requires a live WGPUInstance for surface/present handling —
    // releasing the last external reference here triggers "A valid external
    // Instance reference no longer exists" and the swapchain never composites.

    if (!_surface) {
        ConsoleSubsystem::Get()->Warn("[GfxFactory] wgpuInstanceCreateSurface failed. Falling back to WebGL 2.");
        wgpuDeviceRelease(device);
        _wgpuDevice = nullptr;
        _wgpuQueue = nullptr;
        _backend = GfxBackend::OpenGL;
        return;
    }

    // ── Configure surface ─────────────────────────────────────────────────────
    auto [w, h] = Window::Get()->GetPhysicalSize();
    _swapchainFormat = WGPUTextureFormat_BGRA8Unorm;
    ResizeSwapchain(w, h);

    ConsoleSubsystem::Get()->Info("[GfxFactory] WebGPU initialized successfully.");
    return;
#endif
    _backend = GfxBackend::OpenGL;
}

#if defined(AE_USE_WEBGPU)
WGPUTexture GfxFactory::GetCurrentSwapchainTexture() {
    if (!_surface) return nullptr;
    WGPUSurfaceTexture st{};
    wgpuSurfaceGetCurrentTexture(_surface, &st);
    return st.status == WGPUSurfaceGetCurrentTextureStatus_SuccessOptimal ? st.texture : nullptr;
}

WGPUTextureView GfxFactory::GetCurrentSwapchainView() {
    WGPUTexture texture = GetCurrentSwapchainTexture();
    if (!texture) return nullptr;
    WGPUTextureView view = wgpuTextureCreateView(texture, nullptr);
    wgpuTextureRelease(texture);
    return view;
}

void GfxFactory::ResizeSwapchain(int width, int height) {
    if (!_surface || width <= 0 || height <= 0) return;
    WGPUSurfaceConfiguration cfg{};
    cfg.device = _wgpuDevice;
    cfg.format = _swapchainFormat;
    // Read by GPUCanvasPass, for what is drawn over it.
    cfg.usage = WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopySrc;
    cfg.width = static_cast<uint32_t>(width);
    cfg.height = static_cast<uint32_t>(height);
    cfg.presentMode = WGPUPresentMode_Fifo;
    cfg.alphaMode = WGPUCompositeAlphaMode_Opaque;
    wgpuSurfaceConfigure(_surface, &cfg);
}

void GfxFactory::PresentSwapchain() {
#ifndef __EMSCRIPTEN__
    if (_surface) wgpuSurfacePresent(_surface);
#endif
    // On Emscripten the browser's requestAnimationFrame loop handles presentation
}
#endif// AE_USE_WEBGPU

#else// native

void GfxFactory::Init(SDL_Window* sdlWindow) {
    _sdlWindow = sdlWindow;

    // TODO: Initialize Dawn WebGPU here once Dawn is integrated.
    _backend = GfxBackend::OpenGL;
}

#endif// __EMSCRIPTEN__

// ── Shutdown ─────────────────────────────────────────────────────────────────
void GfxFactory::Shutdown() {
    _framebuffers.clear();// gone with the context
#if defined(__EMSCRIPTEN__) && defined(AE_USE_WEBGPU)
    for (auto& [id, entry] : _gpuTextures)
        wgpuTextureRelease(entry.tex);
    _gpuTextures.clear();
    if (_surface) {
        wgpuSurfaceRelease(_surface);
        _surface = nullptr;
    }
    if (_wgpuDevice) {
        wgpuDeviceRelease(_wgpuDevice);
        _wgpuDevice = nullptr;
    }
    _wgpuQueue = nullptr;
#elif !defined(__EMSCRIPTEN__)
    _sdlWindow = nullptr;
#endif
}

// ── Cross-backend texture upload ─────────────────────────────────────────────
TextureHandle GfxFactory::UploadTexture2D(const uint8_t* pixels, int w, int h, TextureFilter filter) {
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    if (_backend == GfxBackend::WebGPU && _wgpuDevice) {
        uint32_t id = _nextTexID++;

        WGPUTextureDescriptor td{};
        td.size = { static_cast<uint32_t>(w), static_cast<uint32_t>(h), 1 };
        td.format = WGPUTextureFormat_RGBA8Unorm;
        td.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst | WGPUTextureUsage_CopySrc;
        td.dimension = WGPUTextureDimension_2D;
        td.mipLevelCount = 1;
        td.sampleCount = 1;
        WGPUTexture tex = wgpuDeviceCreateTexture(_wgpuDevice, &td);

        WGPUTexelCopyTextureInfo dst{};
        dst.texture = tex;
        dst.aspect = WGPUTextureAspect_All;
        WGPUTexelCopyBufferLayout layout{};
        layout.bytesPerRow = static_cast<uint32_t>(w) * 4;
        layout.rowsPerImage = static_cast<uint32_t>(h);
        WGPUExtent3D extent{ static_cast<uint32_t>(w), static_cast<uint32_t>(h), 1 };
        wgpuQueueWriteTexture(_wgpuQueue, &dst, pixels, static_cast<size_t>(w) * h * 4, &layout, &extent);

        _gpuTextures[id] = { tex, filter };
        return TextureHandle{ id };
    }
#endif
    // OpenGL / WebGL path — filter is baked into the texture object.
    const GLint glFilter = (filter == TextureFilter::Nearest) ? GL_NEAREST : GL_LINEAR;
    GLuint texID;
    glGenTextures(1, &texID);
    glBindTexture(GL_TEXTURE_2D, texID);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, glFilter);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, glFilter);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, pixels);
    glBindTexture(GL_TEXTURE_2D, 0);
    return TextureHandle{ static_cast<uint32_t>(texID) };
}

#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
static uint16_t FloatToHalf(float f);// defined below; needed by UploadTextureRGBA16F
#endif

// Filterable half-float RGBA, wrapped horizontally / clamped vertically — the
// layout an equirectangular HDR environment map wants (longitude wraps at the
// seam, latitude clamps at the poles). Unlike RGBA32F this is linear-filterable
// on every backend, so the sky and IBL lookups get smooth bilinear sampling.
uint32_t GfxFactory::UploadTextureRGBA16F(const float* rgba, int w, int h) {
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    if (_backend == GfxBackend::WebGPU && _wgpuDevice) {
        uint32_t id = _nextTexID++;

        // Full mip chain: the IBL prefilter samples roughness -> LOD, so the env
        // map needs every level. WebGPU has no glGenerateMipmap, so build the
        // chain on the CPU with the same box filter as the GL path and write
        // each level — otherwise rough surfaces mirror the sharp mip 0.
        uint32_t mipCount = 1;
        for (int d = std::max(w, h); d > 1; d >>= 1)
            ++mipCount;

        WGPUTextureDescriptor td{};
        td.size = { static_cast<uint32_t>(w), static_cast<uint32_t>(h), 1 };
        td.format = WGPUTextureFormat_RGBA16Float;
        td.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst;
        td.dimension = WGPUTextureDimension_2D;
        td.mipLevelCount = mipCount;
        td.sampleCount = 1;
        WGPUTexture tex = wgpuDeviceCreateTexture(_wgpuDevice, &td);

        std::vector<float> src(rgba, rgba + static_cast<size_t>(w) * h * 4);
        int lw = w, lh = h;
        for (uint32_t level = 0; level < mipCount; ++level) {
            std::vector<uint16_t> halves(static_cast<size_t>(lw) * lh * 4);
            for (size_t i = 0; i < halves.size(); ++i)
                halves[i] = FloatToHalf(src[i]);

            WGPUTexelCopyTextureInfo dst{};
            dst.texture = tex;
            dst.mipLevel = level;
            dst.aspect = WGPUTextureAspect_All;
            WGPUTexelCopyBufferLayout layout{};
            layout.bytesPerRow = static_cast<uint32_t>(lw) * 4 * 2;// 4 channels * 2 bytes (half)
            layout.rowsPerImage = static_cast<uint32_t>(lh);
            WGPUExtent3D extent{ static_cast<uint32_t>(lw), static_cast<uint32_t>(lh), 1 };
            wgpuQueueWriteTexture(_wgpuQueue, &dst, halves.data(), halves.size() * 2, &layout, &extent);

            if (level + 1 < mipCount) {
                const int dw = std::max(1, lw / 2), dh = std::max(1, lh / 2);
                std::vector<float> down(static_cast<size_t>(dw) * dh * 4);
                for (int y = 0; y < dh; ++y) {
                    for (int x = 0; x < dw; ++x) {
                        const int x0 = std::min(x * 2, lw - 1), x1 = std::min(x * 2 + 1, lw - 1);
                        const int y0 = std::min(y * 2, lh - 1), y1 = std::min(y * 2 + 1, lh - 1);
                        for (int c = 0; c < 4; ++c) {
                            down[(static_cast<size_t>(y) * dw + x) * 4 + c] =
                                0.25f
                                * (src[(static_cast<size_t>(y0) * lw + x0) * 4 + c]
                                   + src[(static_cast<size_t>(y0) * lw + x1) * 4 + c]
                                   + src[(static_cast<size_t>(y1) * lw + x0) * 4 + c]
                                   + src[(static_cast<size_t>(y1) * lw + x1) * 4 + c]);
                        }
                    }
                }
                src = std::move(down);
                lw = dw;
                lh = dh;
            }
        }

        _gpuTextures[id] = { tex, TextureFilter::Linear };// rgba16float is filterable
        return id;
    }
#endif
    GLuint texID;
    glGenTextures(1, &texID);
    glBindTexture(GL_TEXTURE_2D, texID);
    // Mip chain doubles as a cheap IBL prefilter: the PBR shader samples higher
    // LODs for rougher surfaces (roughness -> textureLod bias).
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_REPEAT);// longitude wraps
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);// latitude clamps
    // Source is 32-bit float; the driver converts to the RGBA16F internal format.
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA16F, w, h, 0, GL_RGBA, GL_FLOAT, rgba);

    // Build the mip chain in software instead of glGenerateMipmap. On WebGL2,
    // glGenerateMipmap on an RGBA16F texture requires EXT_color_buffer_float
    // (the format is texture-filterable in core but not color-renderable), and
    // support is spotty even then — so it silently produces no mips, leaving the
    // env with only level 0. The IBL prefilter samples roughness -> LOD, so a
    // missing chain makes every surface mirror the sharp, full-brightness
    // environment (rough floors included). A CPU box-downsample is backend-
    // independent and matches what the shader's textureLod() expects.
    std::vector<float> src(rgba, rgba + static_cast<size_t>(w) * h * 4);
    int lw = w, lh = h, level = 0;
    while (lw > 1 || lh > 1) {
        const int dw = std::max(1, lw / 2), dh = std::max(1, lh / 2);
        std::vector<float> dst(static_cast<size_t>(dw) * dh * 4);
        for (int y = 0; y < dh; ++y) {
            for (int x = 0; x < dw; ++x) {
                const int x0 = std::min(x * 2, lw - 1), x1 = std::min(x * 2 + 1, lw - 1);
                const int y0 = std::min(y * 2, lh - 1), y1 = std::min(y * 2 + 1, lh - 1);
                for (int c = 0; c < 4; ++c) {
                    dst[(static_cast<size_t>(y) * dw + x) * 4 + c] =
                        0.25f
                        * (src[(static_cast<size_t>(y0) * lw + x0) * 4 + c]
                           + src[(static_cast<size_t>(y0) * lw + x1) * 4 + c]
                           + src[(static_cast<size_t>(y1) * lw + x0) * 4 + c]
                           + src[(static_cast<size_t>(y1) * lw + x1) * 4 + c]);
                }
            }
        }
        ++level;
        glTexImage2D(GL_TEXTURE_2D, level, GL_RGBA16F, dw, dh, 0, GL_RGBA, GL_FLOAT, dst.data());
        src = std::move(dst);
        lw = dw;
        lh = dh;
    }
    glBindTexture(GL_TEXTURE_2D, 0);
    return static_cast<uint32_t>(texID);
}

uint32_t GfxFactory::UploadTextureRGBA32F(const float* rgba, int w, int h) {
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    if (_backend == GfxBackend::WebGPU && _wgpuDevice) {
        uint32_t id = _nextTexID++;

        WGPUTextureDescriptor td{};
        td.size = { static_cast<uint32_t>(w), static_cast<uint32_t>(h), 1 };
        td.format = WGPUTextureFormat_RGBA32Float;
        td.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst;
        td.dimension = WGPUTextureDimension_2D;
        td.mipLevelCount = 1;
        td.sampleCount = 1;
        WGPUTexture tex = wgpuDeviceCreateTexture(_wgpuDevice, &td);

        WGPUTexelCopyTextureInfo dst{};
        dst.texture = tex;
        dst.aspect = WGPUTextureAspect_All;
        WGPUTexelCopyBufferLayout layout{};
        layout.bytesPerRow = static_cast<uint32_t>(w) * 4 * 4;// 4 channels * 4 bytes
        layout.rowsPerImage = static_cast<uint32_t>(h);
        WGPUExtent3D extent{ static_cast<uint32_t>(w), static_cast<uint32_t>(h), 1 };
        wgpuQueueWriteTexture(_wgpuQueue, &dst, rgba, static_cast<size_t>(w) * h * 4 * sizeof(float), &layout, &extent);

        // rgba32float is non-filterable; record Nearest so any sampler-based
        // consumer picks a matching (non-filtering) sampler. VAT samples it with
        // textureLoad, which needs no sampler at all.
        _gpuTextures[id] = { tex, TextureFilter::Nearest };
        return id;
    }
#endif
    // OpenGL / WebGL path — NEAREST + CLAMP baked into the texture object.
    GLuint texID;
    glGenTextures(1, &texID);
    glBindTexture(GL_TEXTURE_2D, texID);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA32F, w, h, 0, GL_RGBA, GL_FLOAT, rgba);
    glBindTexture(GL_TEXTURE_2D, 0);
    return static_cast<uint32_t>(texID);
}

TextureHandle GfxFactory::CreateCanvasTexture(int w, int h, TextureFilter filter, int samples) {
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    if (_backend == GfxBackend::WebGPU && _wgpuDevice) {
        WGPUTextureDescriptor td{};
        td.size = { static_cast<uint32_t>(w), static_cast<uint32_t>(h), 1 };
        td.format = WGPUTextureFormat_RGBA8Unorm;
        td.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_CopyDst
                   | WGPUTextureUsage_CopySrc;
        td.dimension = WGPUTextureDimension_2D;
        td.mipLevelCount = 1;
        td.sampleCount = 1;
        const uint32_t id = _nextTexID++;
        GpuTexEntry& entry = _gpuTextures[id];
        entry.tex = wgpuDeviceCreateTexture(_wgpuDevice, &td);// starts out transparent
        entry.filter = filter;
        if (samples > 1) {
            entry.samples = 4;// the only other number WebGPU has
            td.usage = WGPUTextureUsage_RenderAttachment;
            td.sampleCount = entry.samples;
            entry.multisampled = wgpuDeviceCreateTexture(_wgpuDevice, &td);
        }
        return TextureHandle{ id };
    }
#endif
    const std::vector<uint8_t> transparent(static_cast<size_t>(w) * h * 4);
    const TextureHandle id = UploadTexture2D(transparent.data(), w, h, filter);
    GLint most = 1;
    if (samples > 1) glGetIntegerv(GL_MAX_SAMPLES, &most);
    Framebuffer& framebuffer = _framebuffers[id.id];
    framebuffer.width = w;
    framebuffer.height = h;
    framebuffer.samples = std::clamp(samples, 1, std::max<int>(most, 1));
    return id;
}

uint32_t GfxFactory::GetFramebuffer(TextureHandle id) {
    Framebuffer& framebuffer = _framebuffers[id.id];
    if (!framebuffer.texture) {
        glGenFramebuffers(1, &framebuffer.texture);
        glBindFramebuffer(GL_FRAMEBUFFER, framebuffer.texture);
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, id.id, 0);
    }
    return framebuffer.texture;
}

uint32_t GfxFactory::GetDrawFramebuffer(TextureHandle id) {
    Framebuffer& framebuffer = _framebuffers[id.id];
    if (framebuffer.samples == 1) return GetFramebuffer(id);
    if (!framebuffer.multisampled) {
        glGenRenderbuffers(1, &framebuffer.color);
        glBindRenderbuffer(GL_RENDERBUFFER, framebuffer.color);
        glRenderbufferStorageMultisample(
            GL_RENDERBUFFER, framebuffer.samples, GL_RGBA8, framebuffer.width, framebuffer.height
        );
        glBindRenderbuffer(GL_RENDERBUFFER, 0);
        glGenFramebuffers(1, &framebuffer.multisampled);
        glBindFramebuffer(GL_FRAMEBUFFER, framebuffer.multisampled);
        glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_RENDERBUFFER, framebuffer.color);
        glClearColor(0.0f, 0.0f, 0.0f, 0.0f);
        glClear(GL_COLOR_BUFFER_BIT);
    }
    return framebuffer.multisampled;
}

void GfxFactory::ResolveCanvasTexture(TextureHandle id) {
    const uint32_t texture = GetFramebuffer(id);
    const Framebuffer& framebuffer = _framebuffers[id.id];
    if (!framebuffer.multisampled) return;
    glBindFramebuffer(GL_READ_FRAMEBUFFER, framebuffer.multisampled);
    glBindFramebuffer(GL_DRAW_FRAMEBUFFER, texture);
    const int w = framebuffer.width;
    const int h = framebuffer.height;
    glBlitFramebuffer(0, 0, w, h, 0, 0, w, h, GL_COLOR_BUFFER_BIT, GL_NEAREST);
}

void GfxFactory::UseCanvasDepth(TextureHandle id) {
    Framebuffer& framebuffer = _framebuffers[id.id];
    if (!framebuffer.depth) {
        glGenRenderbuffers(1, &framebuffer.depth);
        glBindRenderbuffer(GL_RENDERBUFFER, framebuffer.depth);
        if (framebuffer.samples > 1) {
            glRenderbufferStorageMultisample(
                GL_RENDERBUFFER, framebuffer.samples, GL_DEPTH24_STENCIL8, framebuffer.width, framebuffer.height
            );
        } else {
            glRenderbufferStorage(GL_RENDERBUFFER, GL_DEPTH24_STENCIL8, framebuffer.width, framebuffer.height);
        }
        glBindRenderbuffer(GL_RENDERBUFFER, 0);
        glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_DEPTH_STENCIL_ATTACHMENT, GL_RENDERBUFFER, framebuffer.depth);
    }
    if (!framebuffer.isDepthStale) return;
    framebuffer.isDepthStale = false;
    glDepthMask(GL_TRUE);
    glClear(GL_DEPTH_BUFFER_BIT | GL_STENCIL_BUFFER_BIT);
}

void GfxFactory::ForgetCanvasDepth(TextureHandle id) {
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    if (_backend == GfxBackend::WebGPU) {
        auto it = _gpuTextures.find(id.id);
        if (it != _gpuTextures.end()) it->second.isDepthStale = true;
        return;
    }
#endif
    _framebuffers[id.id].isDepthStale = true;
}

#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
GfxFactory::CanvasAttachments GfxFactory::GetCanvasAttachments(TextureHandle id, bool withDepth) {
    auto it = _gpuTextures.find(id.id);
    if (it == _gpuTextures.end()) return {};
    GpuTexEntry& entry = it->second;
    if (withDepth && !entry.depth) {
        WGPUTextureDescriptor td{};
        td.size = { wgpuTextureGetWidth(entry.tex), wgpuTextureGetHeight(entry.tex), 1 };
        td.format = WGPUTextureFormat_Depth24PlusStencil8;
        td.usage = WGPUTextureUsage_RenderAttachment;
        td.dimension = WGPUTextureDimension_2D;
        td.mipLevelCount = 1;
        td.sampleCount = entry.samples;
        entry.depth = wgpuDeviceCreateTexture(_wgpuDevice, &td);
        entry.isDepthStale = true;
    }
    CanvasAttachments out{ .texture = entry.tex, .multisampled = entry.multisampled, .samples = entry.samples };
    if (withDepth) {
        out.depth = entry.depth;
        out.clearDepth = std::exchange(entry.isDepthStale, false);
    }
    return out;
}
#endif

#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
// WebGPU hands pixels out only later, but a canvas can be read at once, so the
// texture goes through two of them: one that ignores alpha has the exact colours,
// and one that does not has the alpha.
// clang-format off
EM_JS(void, gfx_js_read_texture, (WGPUDevice devicePtr, WGPUTexture texturePtr, int x, int y, int w, int h, uint8_t* out), {
    const device = WebGPU.getJsObject(devicePtr);
    const texture = WebGPU.getJsObject(texturePtr);
    const read = (alphaMode) => {
        const canvas = new OffscreenCanvas(w, h);
        const context = canvas.getContext('webgpu');
        context.configure({ device, format : 'rgba8unorm', usage : GPUTextureUsage.COPY_DST, alphaMode });
        const encoder = device.createCommandEncoder();
        encoder.copyTextureToTexture(
            { texture, origin : [x, y] }, { texture : context.getCurrentTexture() }, [w, h]);
        device.queue.submit([encoder.finish()]);
        const flat = new OffscreenCanvas(w, h).getContext('2d');
        flat.drawImage(canvas, 0, 0);
        return flat.getImageData(0, 0, w, h).data;
    };
    const pixels = read('opaque');
    const alpha = read('premultiplied');
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = alpha[i];
    HEAPU8.set(pixels, out);
});
// clang-format on
#endif

void GfxFactory::ReadTexture2D(TextureHandle id, int x, int y, int w, int h, uint8_t* out) {
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    if (_backend == GfxBackend::WebGPU && _wgpuDevice) {
        WGPUTexture tex = GetWGPUTexture(id);
        if (tex) gfx_js_read_texture(_wgpuDevice, tex, x, y, w, h, out);
        return;
    }
#endif
    GLint bound = 0;
    glGetIntegerv(GL_FRAMEBUFFER_BINDING, &bound);
    glBindFramebuffer(GL_FRAMEBUFFER, GetFramebuffer(id));
    glPixelStorei(GL_PACK_ALIGNMENT, 1);
    glReadPixels(x, y, w, h, GL_RGBA, GL_UNSIGNED_BYTE, out);
    glPixelStorei(GL_PACK_ALIGNMENT, 4);
    glBindFramebuffer(GL_FRAMEBUFFER, static_cast<GLuint>(bound));
}

TextureFilter GfxFactory::GetTextureFilter(TextureHandle id) {
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    auto it = _gpuTextures.find(id.id);
    if (it != _gpuTextures.end()) return it->second.filter;
#else
    (void)id;
#endif
    return TextureFilter::Linear;
}

void GfxFactory::UpdateTexture2D(TextureHandle id, const uint8_t* pixels, int w, int h) {
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    if (_backend == GfxBackend::WebGPU && _wgpuDevice) {
        auto it = _gpuTextures.find(id.id);
        if (it == _gpuTextures.end()) return;

        WGPUTexture tex = it->second.tex;
        if (wgpuTextureGetWidth(tex) != static_cast<uint32_t>(w)
            || wgpuTextureGetHeight(tex) != static_cast<uint32_t>(h)) {
            // WGPUTexture storage is immutable — recreate under the same
            // synthetic id so callers don't need to track resizes. Create the
            // replacement BEFORE releasing the old texture: handles are object-
            // table slots, so release-then-create can hand the new texture the
            // old handle value, and pointer-compare bind-group caches (canvas /
            // forward passes) would keep sampling the stale texture forever.
            WGPUTextureDescriptor td{};
            td.size = { static_cast<uint32_t>(w), static_cast<uint32_t>(h), 1 };
            td.format = WGPUTextureFormat_RGBA8Unorm;
            td.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst | WGPUTextureUsage_CopySrc;
            td.dimension = WGPUTextureDimension_2D;
            td.mipLevelCount = 1;
            td.sampleCount = 1;
            WGPUTexture newTex = wgpuDeviceCreateTexture(_wgpuDevice, &td);
            wgpuTextureRelease(tex);
            tex = newTex;
            it->second.tex = tex;// filter hint preserved
        }

        WGPUTexelCopyTextureInfo dst{};
        dst.texture = tex;
        dst.aspect = WGPUTextureAspect_All;
        WGPUTexelCopyBufferLayout layout{};
        layout.bytesPerRow = static_cast<uint32_t>(w) * 4;
        layout.rowsPerImage = static_cast<uint32_t>(h);
        WGPUExtent3D extent{ static_cast<uint32_t>(w), static_cast<uint32_t>(h), 1 };
        wgpuQueueWriteTexture(_wgpuQueue, &dst, pixels, static_cast<size_t>(w) * h * 4, &layout, &extent);
        return;
    }
#endif
    // OpenGL / WebGL path
    auto texID = static_cast<GLuint>(id.id);
    glBindTexture(GL_TEXTURE_2D, texID);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, pixels);
    glBindTexture(GL_TEXTURE_2D, 0);
}

#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
WGPUTexture GfxFactory::GetWGPUTexture(TextureHandle id) {
    auto it = _gpuTextures.find(id.id);
    return (it != _gpuTextures.end()) ? it->second.tex : nullptr;
}

// IEEE 754 float → half. Heights/masks are finite and mostly 0-1, so denorms
// flush to zero and out-of-range values saturate to ±inf.
static uint16_t FloatToHalf(float f) {
    uint32_t x;
    std::memcpy(&x, &f, sizeof(x));
    const uint16_t sign = static_cast<uint16_t>((x >> 16) & 0x8000);
    const int32_t exp = static_cast<int32_t>((x >> 23) & 0xFF) - 127 + 15;
    const uint16_t man = static_cast<uint16_t>((x >> 13) & 0x3FF);
    if (exp <= 0) return sign;// underflow → signed zero
    if (exp >= 31) return sign | 0x7C00;// overflow → inf
    return sign | static_cast<uint16_t>(exp << 10) | man;
}

static WGPUTexture CreateR16FTexture(WGPUDevice device, WGPUQueue queue, const float* texels, int w, int h) {
    WGPUTextureDescriptor td{};
    td.size = { static_cast<uint32_t>(w), static_cast<uint32_t>(h), 1 };
    td.format = WGPUTextureFormat_R16Float;
    td.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst;
    td.dimension = WGPUTextureDimension_2D;
    td.mipLevelCount = 1;
    td.sampleCount = 1;
    WGPUTexture tex = wgpuDeviceCreateTexture(device, &td);

    std::vector<uint16_t> halves(static_cast<size_t>(w) * h);
    for (size_t i = 0; i < halves.size(); ++i)
        halves[i] = FloatToHalf(texels[i]);

    WGPUTexelCopyTextureInfo dst{};
    dst.texture = tex;
    dst.aspect = WGPUTextureAspect_All;
    WGPUTexelCopyBufferLayout layout{};
    layout.bytesPerRow = static_cast<uint32_t>(w) * 2;
    layout.rowsPerImage = static_cast<uint32_t>(h);
    WGPUExtent3D extent{ static_cast<uint32_t>(w), static_cast<uint32_t>(h), 1 };
    wgpuQueueWriteTexture(queue, &dst, halves.data(), halves.size() * 2, &layout, &extent);
    return tex;
}

TextureHandle GfxFactory::UploadTextureR16F(const float* texels, int w, int h) {
    if (!_wgpuDevice) return {};
    uint32_t id = _nextTexID++;
    _gpuTextures[id] = { CreateR16FTexture(_wgpuDevice, _wgpuQueue, texels, w, h), TextureFilter::Linear };
    return TextureHandle{ id };
}

void GfxFactory::UpdateTextureR16F(TextureHandle id, const float* texels, int w, int h) {
    if (!_wgpuDevice) return;
    auto it = _gpuTextures.find(id.id);
    if (it == _gpuTextures.end()) return;

    WGPUTexture tex = it->second.tex;
    if (wgpuTextureGetWidth(tex) != static_cast<uint32_t>(w) || wgpuTextureGetHeight(tex) != static_cast<uint32_t>(h)) {
        // Same create-before-release ordering as UpdateTexture2D: handles are
        // object-table slots, and pointer-compare bind-group caches must see
        // a new value on resize.
        WGPUTexture newTex = CreateR16FTexture(_wgpuDevice, _wgpuQueue, texels, w, h);
        wgpuTextureRelease(tex);
        it->second.tex = newTex;
        return;
    }

    std::vector<uint16_t> halves(static_cast<size_t>(w) * h);
    for (size_t i = 0; i < halves.size(); ++i)
        halves[i] = FloatToHalf(texels[i]);
    WGPUTexelCopyTextureInfo dst{};
    dst.texture = tex;
    dst.aspect = WGPUTextureAspect_All;
    WGPUTexelCopyBufferLayout layout{};
    layout.bytesPerRow = static_cast<uint32_t>(w) * 2;
    layout.rowsPerImage = static_cast<uint32_t>(h);
    WGPUExtent3D extent{ static_cast<uint32_t>(w), static_cast<uint32_t>(h), 1 };
    wgpuQueueWriteTexture(_wgpuQueue, &dst, halves.data(), halves.size() * 2, &layout, &extent);
}

TextureHandle GfxFactory::UploadCompressedTexture2D(
    TextureCompressionFormat format, const uint8_t* data, size_t dataSize, int w, int h
) {
    if (format == TextureCompressionFormat::None || !_wgpuDevice) return {};

    WGPUTextureFormat wgpuFormat;
    switch (format) {
    case TextureCompressionFormat::BC7:
        wgpuFormat = WGPUTextureFormat_BC7RGBAUnorm;
        break;
    case TextureCompressionFormat::ETC2:
        wgpuFormat = WGPUTextureFormat_ETC2RGBA8Unorm;
        break;
    case TextureCompressionFormat::ASTC4x4:
        wgpuFormat = WGPUTextureFormat_ASTC4x4Unorm;
        break;
    default:
        return {};
    }

    uint32_t id = _nextTexID++;

    WGPUTextureDescriptor td{};
    td.size = { static_cast<uint32_t>(w), static_cast<uint32_t>(h), 1 };
    td.format = wgpuFormat;
    td.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst;
    td.dimension = WGPUTextureDimension_2D;
    td.mipLevelCount = 1;
    td.sampleCount = 1;
    WGPUTexture tex = wgpuDeviceCreateTexture(_wgpuDevice, &td);

    WGPUTexelCopyTextureInfo dst{};
    dst.texture = tex;
    dst.aspect = WGPUTextureAspect_All;

    // BC7 / ETC2RGBA8 / ASTC4x4 all use 4x4 blocks at 16 bytes/block.
    const uint32_t blocksWide = (static_cast<uint32_t>(w) + 3) / 4;
    WGPUTexelCopyBufferLayout layout{};
    layout.bytesPerRow = blocksWide * 16;
    layout.rowsPerImage = static_cast<uint32_t>(h);
    WGPUExtent3D extent{ static_cast<uint32_t>(w), static_cast<uint32_t>(h), 1 };
    wgpuQueueWriteTexture(_wgpuQueue, &dst, data, dataSize, &layout, &extent);

    // Compressed textures are photographic/material maps → Linear.
    _gpuTextures[id] = { tex, TextureFilter::Linear };
    return TextureHandle{ id };
}
#endif

void GfxFactory::ReleaseTexture(TextureHandle id) {
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    if (_backend == GfxBackend::WebGPU) {
        auto it = _gpuTextures.find(id.id);
        if (it != _gpuTextures.end()) {
            for (WGPUTexture texture : { it->second.tex, it->second.multisampled, it->second.depth })
                if (texture) wgpuTextureRelease(texture);
            _gpuTextures.erase(it);
        }
        return;
    }
#endif
    auto framebuffer = _framebuffers.find(id.id);
    if (framebuffer != _framebuffers.end()) {
        // Zeros are ignored.
        const std::array<GLuint, 2> framebuffers = { framebuffer->second.texture, framebuffer->second.multisampled };
        const std::array<GLuint, 2> renderbuffers = { framebuffer->second.color, framebuffer->second.depth };
        glDeleteFramebuffers(2, framebuffers.data());
        glDeleteRenderbuffers(2, renderbuffers.data());
        _framebuffers.erase(framebuffer);
    }
    auto texID = static_cast<GLuint>(id.id);
    glDeleteTextures(1, &texID);
}

// ── Factory methods ──────────────────────────────────────────────────────────
std::unique_ptr<Buffer> GfxFactory::CreateBuffer() {
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    if (_backend == GfxBackend::WebGPU && _wgpuDevice) return std::make_unique<GPUBuffer>(_wgpuDevice, _wgpuQueue);
#elif !defined(__EMSCRIPTEN__)
    (void)_sdlWindow;
#endif
    return std::make_unique<GLBuffer>();
}

std::unique_ptr<RenderTarget> GfxFactory::CreateRenderTarget(const RenderTarget::Props& props) {
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    if (_backend == GfxBackend::WebGPU && _wgpuDevice) return std::make_unique<GPURenderTarget>(_wgpuDevice, props);
#elif !defined(__EMSCRIPTEN__)
    (void)_sdlWindow;
#endif
    return std::make_unique<GLRenderTarget>(props);
}
