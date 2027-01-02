#pragma once
#include "buffer.hpp"
#include "render_target.hpp"
#include "window.hpp"
#include <cstdint>
#include <memory>
#include <unordered_map>

#ifndef __EMSCRIPTEN__
struct SDL_Window;
#endif
#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
#include <webgpu/webgpu.h>
#endif

// Static factory — call Init() once after the window is ready, then use
// CreateBuffer() / CreateRenderTarget() everywhere that needs a GPU resource.
//
// AE_USE_WEBGPU (CMake option, default OFF):
//   Controls whether WebGPU support is compiled in.
//   The actual backend is chosen at runtime:
//     - WebGPU support compiled in AND browser/device reports availability
//       → attempts WebGPU; falls back to OpenGL/WebGL 2 on failure
//     - WebGPU support not compiled in, OR unavailable at runtime
//       → OpenGL 4.1 (native) / WebGL 2 (Emscripten)
class GfxFactory {
public:
#ifdef __EMSCRIPTEN__
    // Web: requests WebGPU adapter+device synchronously (requires -sASYNCIFY=1);
    // falls back to WebGL 2 if WebGPU is unavailable or any step fails.
    static void Init();
#if defined(AE_USE_WEBGPU)
    static WGPUDevice GetWebGPUDevice() {
        return _wgpuDevice;
    }
    static WGPUQueue GetWebGPUQueue() {
        return _wgpuQueue;
    }
    static WGPUTextureFormat GetSwapchainFormat() {
        return _swapchainFormat;
    }
    // Returns the current swapchain texture view (caller must wgpuTextureViewRelease).
    // Returns nullptr if the surface isn't ready yet.
    static WGPUTextureView GetCurrentSwapchainView();
    // The texture itself, to read it too (caller must wgpuTextureRelease).
    static WGPUTexture GetCurrentSwapchainTexture();
    static void PresentSwapchain();
    // The surface keeps the size it was configured with; call when the window's
    // framebuffer changes. No-op before the surface exists.
    static void ResizeSwapchain(int width, int height);
#endif
#else
    // Native: stores sdlWindow for future Dawn surface creation.
    // Currently always falls back to OpenGL until Dawn is integrated.
    static void Init(SDL_Window* sdlWindow = nullptr);
#endif

    static void Shutdown();

    static GfxBackend GetBackend() {
        return _backend;
    }

    static std::unique_ptr<Buffer> CreateBuffer();
    static std::unique_ptr<RenderTarget> CreateRenderTarget(const RenderTarget::Props& props);

    // Cross-backend texture upload.
    //   OpenGL  path: creates a GL texture and returns the GL handle.
    //   WebGPU  path: creates a WGPUTexture, stores it internally, returns
    //                 a synthetic ID usable with GetWGPUTexture().
    // pixels must be RGBA8 (4 bytes per pixel, w*h pixels).
    // `filter` records how the texture should be sampled (see TextureFilter):
    // on GL it's applied via glTexParameteri; on WebGPU it's remembered so
    // GPUCanvasPass can bind a matching sampler. Defaults to Linear.
    static TextureHandle
        UploadTexture2D(const uint8_t* pixels, int w, int h, TextureFilter filter = TextureFilter::Linear);

    // Cross-backend RGBA float (32-bit) data texture, sampled unfiltered.
    // Used for Vertex Animation Textures (position/normal per vertex/frame),
    // where exact texel values matter and NEAREST/CLAMP is required.
    //   OpenGL  path: RGBA32F GL texture (NEAREST, CLAMP_TO_EDGE); returns the
    //                 GL handle, usable directly with glBindTexture.
    //   WebGPU  path: rgba32float WGPUTexture (non-filterable — sample it with
    //                 textureLoad, not a sampler); returns a synthetic ID usable
    //                 with GetWGPUTexture()/ReleaseTexture().
    // `rgba` holds w*h*4 floats, row-major.
    static uint32_t UploadTextureRGBA32F(const float* rgba, int w, int h);

    // Cross-backend filterable half-float RGBA texture (RGBA16F / rgba16float),
    // wrapped horizontally and clamped vertically — for equirectangular HDR
    // environment maps (skybox + IBL). Returns the GL handle on OpenGL or a
    // synthetic ID on WebGPU (GetWGPUTexture/ReleaseTexture). `rgba` holds
    // w*h*4 floats, row-major.
    static uint32_t UploadTextureRGBA16F(const float* rgba, int w, int h);

    // A transparent RGBA texture to draw into (BatchRenderer2D::SetTarget), and to
    // draw with like any other. UpdateTexture2D must not be used on it. With more than
    // one sample (4, as far as the device goes) the edges drawn into it are smooth.
    static TextureHandle
        CreateCanvasTexture(int w, int h, TextureFilter filter = TextureFilter::Linear, int samples = 1);

    // OpenGL: a framebuffer with an RGBA texture in it, to read it or copy into it. It
    // goes with the texture.
    static uint32_t GetFramebuffer(TextureHandle id);

    // OpenGL: the framebuffer to draw into a canvas texture with: the one above, or one
    // with more samples.
    static uint32_t GetDrawFramebuffer(TextureHandle id);
    // OpenGL: brings what was drawn with more samples into the texture itself.
    static void ResolveCanvasTexture(TextureHandle id);
    // OpenGL: gives the draw framebuffer, which must be bound, a depth and stencil buffer. It is
    // cleared when it holds nothing of use.
    static void UseCanvasDepth(TextureHandle id);
    // What is in the depth buffer of a canvas texture is no longer wanted: call it when
    // the colours are cleared.
    static void ForgetCanvasDepth(TextureHandle id);

    // Copies part of an RGBA texture out, rows from the top, and waits for it: for
    // saving pictures, not for every frame.
    static void ReadTexture2D(TextureHandle id, int x, int y, int w, int h, uint8_t* out);

    // Filter hint recorded for a texture at upload time. Returns Linear for
    // unknown IDs. Consulted by GPUCanvasPass to pick its sampler; on GL the
    // filter is already baked into the texture, so callers rarely need this.
    static TextureFilter GetTextureFilter(TextureHandle id);

    // Cross-backend update of an existing texture's pixel contents. id must
    // have come from UploadTexture2D(). pixels must be RGBA8 (4 bytes per
    // pixel, w*h pixels). If w/h differ from the size the texture was
    // created with, storage is reallocated under the same id (the WebGPU
    // texture object is immutable, so this releases and recreates it
    // internally; callers don't need to know or care).
    //   OpenGL  path: glTexImage2D (always reallocates; simplest way to
    //                 handle same-size updates and resizes uniformly).
    //   WebGPU  path: wgpuQueueWriteTexture, recreating the WGPUTexture
    //                 first if the size changed.
    static void UpdateTexture2D(TextureHandle id, const uint8_t* pixels, int w, int h);

    // Cross-backend texture release. id must have come from UploadTexture2D()
    // or UploadCompressedTexture2D().
    //   OpenGL path: glDeleteTextures.
    //   WebGPU path: releases the WGPUTexture and erases it from the registry.
    static void ReleaseTexture(TextureHandle id);

    // Block-compressed texture format negotiated with the WebGPU adapter/device
    // at Init() time (queried via wgpuAdapterHasFeature, not just requested).
    // TextureCompressionFormat::None on the OpenGL backend, or on WebGPU if the
    // adapter granted none of the BC/ETC2/ASTC features.
    static TextureCompressionFormat GetSupportedCompressionFormat() {
        return _compressionFormat;
    }

#if defined(AE_USE_WEBGPU) && defined(__EMSCRIPTEN__)
    // Returns the WGPUTexture previously registered via UploadTexture2D()
    // or UploadCompressedTexture2D().
    // Returns nullptr if the ID is unknown.
    static WGPUTexture GetWGPUTexture(TextureHandle id);

    // What a render pass into a canvas texture needs.
    struct CanvasAttachments {
        WGPUTexture texture = nullptr;
        WGPUTexture multisampled = nullptr;// to draw on, with `texture` to resolve to
        uint32_t samples = 1;
        WGPUTexture depth = nullptr;// Depth24PlusStencil8, when asked for
        bool clearDepth = false;// it holds nothing of use
    };
    static CanvasAttachments GetCanvasAttachments(TextureHandle id, bool withDepth);

    // WebGPU-only: uploads pre-transcoded block-compressed texture data.
    // `format` must match GetSupportedCompressionFormat() (caller transcodes
    // accordingly); `w`/`h` must be multiples of 4 (the block size for all of
    // BC7/ETC2/ASTC4x4). Returns a synthetic ID usable with GetWGPUTexture()
    // and ReleaseTexture(), or an invalid handle if format is None or the
    // device lacks the feature.
    static TextureHandle
        UploadCompressedTexture2D(TextureCompressionFormat format, const uint8_t* data, size_t dataSize, int w, int h);

    // WebGPU-only: single-channel half-float texture from float data (heights,
    // masks) — the same GL_R16F path the GLES/WebGL2 backend uses for
    // heightmaps. r16float is filterable core WebGPU, so it binds like any
    // other sampled texture. float→f16 conversion happens internally.
    // Returns a synthetic ID usable with GetWGPUTexture()/ReleaseTexture()/
    // UpdateTextureR16F().
    static TextureHandle UploadTextureR16F(const float* texels, int w, int h);

    // Update (and resize, same semantics as UpdateTexture2D) an r16float
    // texture created by UploadTextureR16F().
    static void UpdateTextureR16F(TextureHandle id, const float* texels, int w, int h);
#endif

private:
    struct Framebuffer {// OpenGL
        uint32_t texture = 0;// holds the texture itself
        uint32_t multisampled = 0;
        uint32_t color = 0;// renderbuffer of `multisampled`
        uint32_t depth = 0;// renderbuffer of the one that is drawn on
        int width = 0;
        int height = 0;
        int samples = 1;
        bool isDepthStale = true;
    };
    static std::unordered_map<uint32_t, Framebuffer> _framebuffers;// by texture
    static GfxBackend _backend;
    static TextureCompressionFormat _compressionFormat;

#if defined(__EMSCRIPTEN__) && defined(AE_USE_WEBGPU)
    static WGPUDevice _wgpuDevice;
    static WGPUQueue _wgpuQueue;
    static WGPUSurface _surface;
    static WGPUTextureFormat _swapchainFormat;
    struct GpuTexEntry {
        WGPUTexture tex = nullptr;
        TextureFilter filter = TextureFilter::Linear;
        // Canvas textures only.
        uint32_t samples = 1;
        WGPUTexture multisampled = nullptr;
        WGPUTexture depth = nullptr;
        bool isDepthStale = true;
    };
    static std::unordered_map<uint32_t, GpuTexEntry> _gpuTextures;
    static uint32_t _nextTexID;
#elif !defined(__EMSCRIPTEN__)
    static SDL_Window* _sdlWindow;
#endif
};
