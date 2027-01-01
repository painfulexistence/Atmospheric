# Examples are ordered as living documentation: a progressive tour of engine
# features — 2D first, then 3D, then networking, with the scripting
# frontends last. (Getting-started / minimal 2D sprite lives in the separate
# Atmospheric-Starter repo.)

# ── 2D ───────────────────────────────────────────────────────────────────────
add_subdirectory(Animation)          # sprite-sheet 2D animation (FlipbookComponent)
add_subdirectory(MidnightSkyraiders) # 2D sprite gameplay
add_subdirectory(CardBattle)         # immediate-mode 2D primitives, asset-free
add_subdirectory(RPG)                # 2D tilemap + 2D lighting + animation
add_subdirectory(Physics2D)          # Box2D 2D physics
add_subdirectory(VideoPlayer)        # FFmpeg decode → texture

# ── 3D ───────────────────────────────────────────────────────────────────────
add_subdirectory(3DBasics)           # scene JSON + components, PBR, 2D+3D basics
add_subdirectory(VoxelWorld)         # voxel streaming, fly camera, bloom
add_subdirectory(MicroVoxel)         # raymarched micro voxels (DDA over 3D texture)
add_subdirectory(Terrain)            # procedural / heightmap terrain, RmlUi HUD
add_subdirectory(TerrainStreaming)   # 10km x 10km streamed open-world terrain (TerrainStreamer)
add_subdirectory(GLTFViewer)         # glTF/GLB model viewer via the prefab import line
if(AE_USE_TINYUSDZ)
    # On by default on every platform, web included (TinyUSDZ builds to WASM).
    add_subdirectory(USDViewer)      # USD scene viewer via the prefab import line
endif()

# ── Networking ───────────────────────────────────────────────────────────────
add_subdirectory(MultiplayerSandbox) # deterministic lockstep netplay
if(NOT EMSCRIPTEN)
    add_subdirectory(RelayServer)    # headless UDP relay (server deployment shape)
    add_subdirectory(HideAndSeek)    # server-authoritative asymmetric PvP netcode
endif()
# Deathmatch's client also builds for web as a single-player (--local) demo: the
# embedded authority is reached over an in-process LoopbackDatagramSocket, so no
# UDP/WebTransport is needed. Its dedicated server stays native-only (guarded
# inside). Lag compensation + prediction/reconciliation FPS netcode.
add_subdirectory(Deathmatch)

# ── Scripting ────────────────────────────────────────────────────────────────
add_subdirectory(LuaScripting)       # Löve2D-style Lua scripting frontend
# JavaScript/ is a Vite project on Engine/frontends/js (scripts/buildJs.sh): 3D
# world, physics and sound under a PixiJS-style stage.

#add_subdirectory(MazeFPS)
