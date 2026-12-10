# Redline Rivals

A street racing career game made with [Messier Engine](https://github.com/anteroul/messier-engine), a WebGPU game
engine and editor that runs in the browser.

Pick your first car, race five rivals on three night and dusk circuits, earn prize money by where you finish, and
spend it in the autoshop on parts, tuning and paint. The later series need upgrades: rivals get faster and better
equipped each tier.

| What | Where |
| --- | --- |
| **Arcade car handling** | A bicycle model in plain TypeScript: grip-limited turning, sideways slides that the handbrake lets run, barriers and car-to-car bumps (`scripts/CarSim.ts`) |
| **AI rivals** | Each follows the racing line at the speed its grip allows there, cuts toward the apex, overtakes slower cars on the side with more room and backs out when stuck |
| **Game UI** | Menus, the garage's tabs, sliders and paint swatches are Messier UI widgets, worked by mouse, keyboard or gamepad focus; the race HUD (positions, minimap, speedometer, nitrous) is drawn with `draw2d` |
| **Input actions** | Throttle, brake, steering and the rest are actions bound to keys and gamepad controls in `project.json`, so the keyboard and a gamepad both work, with rumble on crashes |
| **Audio** | A synthesized engine note per car that follows its revs and gear, skids, crashes and a five-song soundtrack streamed on the music bus, carried across scene changes |
| **Save data** | The career (money, car, parts, tuning, paint, best laps) is kept between sessions |
| **Particles and lights** | Tyre smoke, sparks on barrier hits, nitrous flames, headlights at night, bloom on the neon |
| **Generated content** | The cars, tracks, songs and every scene come from scripts in `tools/` |

## Open it

You need the Messier editor in Chrome or Edge (project folders use the File System Access API).

1. Clone this repository.
2. In the editor, **☰ → Open Project…** and pick the cloned folder.
3. Press **▶ Play** (the game starts at **Main Menu**), or **Build** to download it as a single web page.

## Controls

| | Keyboard | Gamepad |
| --- | --- | --- |
| Throttle / brake and reverse | W / S or ↑ / ↓ | RT / LT |
| Steer | A D or ← → | Left stick, D-pad |
| Handbrake (drift) | Space | X |
| Nitrous (after buying the kit) | Shift | A |
| Camera (chase, far, hood) | C | Y |
| Back on the road | R | View |
| Pause | Esc or P | Start |
| Garage tabs | Q / E | LB / RB |

## The career

- **Six cars:** Kestrel RS (light and grippy), Vesper GT (balanced), Brute V8 (fast, a handful), Nimbus E (electric,
  quickest off the line), Rook RX (rally hatch, the sharpest steering) and Phantom 9 (the highest top speed).
- **Autoshop:** seven parts with three levels each (engine, turbo, transmission, tires, suspension, an aero kit with a
  spoiler, nitrous), four free tuning sliders (gearing, steering, handling balance, downforce), eight paints and a
  metallic finish.
- **Races:** Harbor Loop (night, tier 1, free entry), Sunset Canyon (dusk, tier 2) and Neon Heights (night, tier 3).
  Prizes go down to last place.

**Settings → Reset Career** erases the saved career. **Quit** on the main menu closes the game where the browser
allows it.

## How it's made

| | |
| --- | --- |
| `scripts/RaceManager.ts` | A race: grid, countdown, laps, positions, camera, HUD, pause, results and payout |
| `scripts/CarSim.ts` | Car handling, barriers and bumps, and the AI driver |
| `scripts/Tracks.ts` | The racing line: where a car is along the track, curvature, the AI's speed profile |
| `scripts/TrackData.ts` | Generated: each track's centre line |
| `scripts/GameData.ts` | The cars, parts, tracks and prizes, and the saved career |
| `scripts/Garage.ts`, `CarSelect.ts`, `MainMenu.ts` | The other screens |
| `scripts/MusicPlayer.ts` | Playlists on the music bus that survive scene changes |
| `tools/models.mjs` | Generates the cars and tracks (`assets/cars`, `assets/tracks`) |
| `tools/music.mjs` | Synthesizes the soundtrack and encodes it with `lame` |
| `tools/generate.mjs` | Rebuilds the models, the track data and all six scenes through `messier mcp`'s tools |

The tools need a clone of the engine; `MESSIER_ENGINE` points at it (default `../messier-engine`). Regenerating replaces
the scenes, so changes made to them in the editor are lost (close the project in the editor first, or it writes its
open scene back):

```sh
nix shell nixpkgs#nodejs_22 nixpkgs#lame -c node tools/music.mjs   # only when the songs change
nix shell nixpkgs#nodejs_22 -c node tools/generate.mjs
```

With the engine's command line, the game can be built or play-tested without the editor. The save flag `autopilot`
lets an AI drive your car:

```sh
node ../messier-engine/scripts/messier.mjs build . --out "Redline Rivals.zip"
echo '{"career":{"car":"vesper","money":2500},"autopilot":true}' > save.json
node ../messier-engine/scripts/messier.mjs run . --scene "Harbor Loop" --seconds 200 --save save.json
```
