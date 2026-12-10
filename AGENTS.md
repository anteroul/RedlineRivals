# Redline Rivals

A Messier game project. Open this folder in the Messier editor (☰ → Open Project…): the editor writes your changes back here and
picks up changes made outside it.

## Layout

- `project.json`: the project name, the start scene, the build settings (scene order) and the input actions.
- `scenes/<Name>.messier`: one scene each, as JSON (objects, components, settings).
- `scripts/<Name>.ts`: one script each: `export default class <Name> extends Script { … }`, importing only from `'messier'`.
- `assets/**`: imported models, images, sounds and prefabs; every file has a `<file>.meta` holding its id. Move or rename an asset
  together with its `.meta`, or scenes lose it.
- `.messier/messier.d.ts` and `tsconfig.json`: the script API's types, so editors and `tsc` can check `scripts/`.

## For coding agents

`messier` below is the engine's command line (`node scripts/messier.mjs` in the Messier engine repository).

- Check the project after changing files: `messier check .` (`--json` for a machine-readable report).
- Run a scene headlessly: `messier run . --scene Main --seconds 5` (script errors, logs and where objects ended up).
- The MCP server (`messier mcp .`) reads and edits scenes through tools (`get_scene`, `set_transform`, `set_material`,
  `write_script`, `run_scene`…), validating every value, instead of editing scene JSON by hand.
- Units are meters with +Y up; rotations are Euler degrees (XYZ). Lights and cameras face their local -Z axis. Material and light
  colors are linear RGB, 2D colors display-space RGBA.
- Read controls through input actions, so keyboards and gamepads both work: `input.vector('move')`, `input.axis('horizontal')`
  (built in) or your own (`input.pressed('jump')`), defined in `project.json` under `"input"` (the MCP tool `set_input_action`).
- Animate from scripts with `this.tween(this.transform, { position: [0, 2, 0] }, 0.5)`, wait with `await this.after(1)` or repeat with
  `this.every(2, fn)` (they stop with the behaviour), and keep progress between sessions with `save.get('best', 0)` / `save.set('best', n)`.
- For characters that walk round walls: a NavMesh Surface (`set_nav_mesh_surface`) and NavMesh Agents (`set_nav_mesh_agent`); scripts call
  `agent.setDestination(point)`. Check a level with `bake_nav_mesh` and `find_path`.
