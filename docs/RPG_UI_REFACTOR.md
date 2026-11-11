# RPG example — UI refactor & analysis

This note documents the refactor of `Examples/RPG` away from immediate-mode UI,
and answers three questions: how the battle screen is put on screen, whether it
used the engine's existing UI system, and what is still missing to build a
text-heavy / narrative ("React-style") game on this engine.

## 1. How the battle screen appears

The battle is a mode of a small state machine, driven by components — not a
scene of its own:

1. `EnemyAIComponent::OnTick` (components.hpp) detects a player↔enemy rect
   overlap and calls back into `RPGGame::StartBattle`.
2. `BattleSystemComponent::StartBattle` flips `GameMode` to
   `BattleTransitionIn`, snapshots the enemy's stats into `BattleState`
   (`enemyStats/enemyNames/enemyIndices`), and `RPGGame::OnUpdate` fades to
   black over `_transition`.
3. At full fade, mode becomes `Battle`. `RPGGame::OnUpdate`'s `Battle` case does
   **no rendering** — the battle view is driven entirely by
   `BattleSystemComponent::OnTick`.
4. `OnTick` runs `UpdateBattle` (input + the `BattlePhase` turn state machine:
   `PlayerMenu → PlayerSkillMenu/ItemMenu → EnemyAction → Victory/Defeat/Flee`)
   and then reconciles the current `BattleState` onto the view.

Cursor state (`menuSel/skillSel/itemSel/targetIdx`) lives in C++; the view only
reflects it.

## 2. Did it use the existing UI system? (before → after)

**Before: no.** The engine ships two retained UI paths —

- **CanvasDrawable components** (`SpriteComponent` / `Text2DComponent` /
  `ShapeRendererComponent`): layer/z-sorted, batched by the `CanvasPass`.
- **RmlUi via `UIPageComponent`**: an HTML/CSS document (`.rml` + `.rcss`) with
  flow layout, word-wrap, data-driven updates and listener wiring, composited by
  the UI pass (layers ≥ `LAYER_UI_BACK`). This is the engine's "React-like"
  declarative UI, exemplified by Terrain / MultiplayerSandbox / TerrainStreaming.

The old battle screen (and explore HUD, and dialogue) used **neither**. Every
panel, bar, cursor row and log line was recomputed from magic 800×600 pixel
constants and re-issued each frame with `gfx->DrawQuad/DrawRect/DrawText`. The
`DrawPanel/DrawHPBar/DrawMPBar` helpers were even **duplicated** between
`main.cpp` (explore HUD) and `components.hpp` (battle).

**After: yes — a hybrid, split by the rendering pass each part belongs in.**

| Part | System | Why |
| --- | --- | --- |
| Battle backdrop, scanlines, combatant sprites | **Canvas** (`ui_kit.hpp`: `Quad`, `Sprite`) | Share the game's pixel/render space; sprites need per-frame UVs from a `FlipbookComponent`, tint, and shake. |
| Battle menus / skill·item lists / log / player stats / enemy read-outs | **RmlUi** (`BattleUIPage : UIPageComponent`, `assets/ui/battle.rml`) | Structured text; laid out and styled by RCSS; state pushed in from C++. |
| Explore HUD (LV/EXP, HP/MP, gold, hint) | **RmlUi** (`HudUIPage`, `hud.rml`) | Kills the immediate-mode copy shared with battle. |
| Dialogue box | **RmlUi** (`DialogueUIPage`, `dialogue.rml`) | Word-wrap + typewriter; seeds the narrative path. |

### Why hybrid, and a rendering-pass constraint worth knowing

Immediate `gfx->Draw*` calls are appended to the canvas queue **after** the
sorted `CanvasDrawable`s, with no interleave — so immediate draws always
composite *on top of* Canvas components. You therefore cannot half-migrate a
single pass (e.g. make the HUD Canvas components while the tilemap stays
immediate — the tilemap would paint over it). RmlUi sidesteps this because it is
a **separate pass on top**, so RmlUi HUD/menus correctly overlay the immediate
world. That is exactly why menus/log/dialogue went to RmlUi while the
world-coupled sprites went to Canvas.

Keyboard is now bridged into RmlUi (see §5): `InputSubsystem` forwards
navigation/activation key edges to the RmlUi context (the counterpart to the
existing mouse forwarding), and the battle menu items are focusable
(`tab-index: auto`) with `:focus` styling. `BattleUIPage` reflects the C++ cursor
into real RmlUi focus via `Element::Focus()`. C++ still owns the arrow
navigation (reliable, and the `.sel` class remains a visual fallback), so nothing
breaks if a given RmlUi build's spatial-nav behaviour differs; flipping to
fully RmlUi-owned arrow navigation is then just adding `nav-*` RCSS and dropping
the C++ arrow handling.

### Explore world — also componentized (no immediate mode left)

The explore world was moved onto Canvas components too, so the example now
issues **no immediate `gfx->Draw*` calls at all**:

- `TilemapComponent` (engine: `Atmospheric/tilemap_component.hpp`) — a
  `CanvasDrawable` that mirrors `Tilemap2D::Draw`'s cull + UV math but emits
  batched textured quads.
- entity **SpriteComponents** for player / enemies / NPCs, driven by their
  `FlipbookComponent`s and repositioned each frame from the camera.
- `Lighting2DComponent` (engine: `Atmospheric/lighting_2d_component.hpp`) — a
  `CanvasDrawable` replicating `LightingSystem2D::Apply` (ambient overlay + soft
  light rings) through the batch renderer, on `LAYER_EFFECTS` (above the sprites,
  below the RmlUi HUD).
- the transition/fade is a Canvas quad whose alpha is driven each frame.

These three plus a reusable **`Camera2DComponent`** (engine:
`Atmospheric/camera_2d_component.hpp`) are now engine components, header-only so
any 2D game can use them. The camera is **screen-space** (top-left origin, +Y
down): `Follow()` + `ClampToMap()` + `GetOffset()`, exactly the `camX/camY` the
tilemap and `SpriteComponent` already speak — it replaces the RPG's hand-rolled
`CameraFollow`/`CameraClamp`.

It deliberately does **not** drive the perspective/ortho `CameraComponent`.
`CameraComponent::SetOrthographic` builds `glm::ortho(-w/2, w/2, -h/2, h/2)` —
centred on the origin with **+Y up**, i.e. upside-down relative to 2D tile space
(top-left, +Y down) — and no example exercises that CanvasPass path. Adopting it
for 2D would need a Y-flip in the camera/CanvasPass **and** a per-mode reset
(the CanvasPass uses one camera for *all* canvas layers, so the fixed-position
battle visuals would otherwise scroll off). That engine-side change — ortho 2D
support in `CameraComponent`/CanvasPass — is the remaining follow-up.

Known cosmetic notes: the battle portrait's idle animation may freeze while the
player's world view GameObject is inactive during battle; and the startup
fade-in now sits under the RmlUi HUD rather than over it.

## 3. What's missing for a text-heavy / narrative game

The `DialogueBox` here is the seed; a real narrative game still needs:

**Systems**
- **DialogueSystem / narrative runtime** — a script/graph format (lines,
  speakers, choices, branches, conditions, variables/flags) and a runner. Today
  "dialogue" is a `std::string` + timer and NPCs hold a flat `vector<string>`
  cycled by index — no branching, choices or state.
- **Rich text / advanced layout** — inline color/bold spans, inline icons and
  portraits, auto-height. (RmlUi already gives word-wrap and flow, which the
  `DialogueBox` uses; rich spans are the next step.)
- **Localization / string tables** — externalized strings, not literals.
- **Save/load of narrative state** — flags, visited nodes, variables.
- **RmlUi keyboard-focus navigation** — the keyboard→RmlUi bridge now exists
  (`InputSubsystem` forwards key edges; battle items are focusable and take real
  `Element::Focus()`). Remaining: `nav-*` spatial navigation and letting RmlUi
  fully own arrow movement + Enter-to-activate, instead of the C++ cursor that
  currently retains authority.
- **Audio hooks** — per-char blip, voice lines.

**Reusable components / widgets**
- `DialogueBoxComponent` (done, minimal), `ChoiceMenuComponent`,
  `PortraitComponent`, a generic `MenuListComponent` (to remove the duplicated
  battle/skill/item selection logic), and a `Backlog/History` view.
- `TilemapComponent` / `Lighting2DComponent` / `Camera2DComponent` are now
  engine components (header-only). Remaining: a true ortho 2D camera path
  (Y-flip + per-mode reset in `CameraComponent`/CanvasPass) so world sprites draw
  in world space instead of being repositioned each frame.

## 4. Files

- `ui_kit.hpp` — Canvas `Quad` / `Sprite` handles.
- engine `Atmospheric/{tilemap_component,lighting_2d_component,camera_2d_component}.hpp` — reusable 2D world components (header-only).
- `hud_ui_page.hpp`, `battle_ui_page.hpp`, `dialogue_ui_page.hpp` — `UIPageComponent` subclasses.
- `assets/ui/{hud,battle,dialogue}.{rml,rcss}` — the documents.
- `components.hpp` — `BattleSystemComponent` now drives a Canvas `BattleScene` + the RmlUi `BattleUIPage`; all `DrawBattle*` removed.
- `main.cpp` — HUD/dialogue via `UIPageComponent`; explore world via Canvas components; no immediate draws remain.
- `CMakeLists.txt` — stages the game's `assets/ui` into the Emscripten preload.
- `Engine/src/input_subsystem.cpp` (engine) — forwards keyboard key edges to the
  RmlUi context, so focused documents can be keyboard-driven. Additive; a no-op
  for examples that don't focus RmlUi elements.

## 5. Build/verification status

This refactor was written against the engine's APIs (verified against the
migrated Terrain / MultiplayerSandbox usages) but **was not compiled or run** in
the environment it was authored in (no bootstrapped vcpkg / RmlUi toolchain).
The RML layout/positions are best-effort and may need visual tuning; the C++/RmlUi
API usage mirrors working examples. Please build and eyeball before relying on it.
