# Redline Rivals

A street racing career game made with Messier. Pick your first car, race five rivals on three tracks, earn prize
money by your finishing position, and spend it in the autoshop on parts, tuning and paint.

## Playing

Open this folder in the Messier editor and press Play (the build starts at **Main Menu**), or build it:

```sh
node ../messier-engine/scripts/messier.mjs build . --out "Redline Rivals.zip"
```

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

- **Cars** (`scripts/GameData.ts`): Kestrel RS (light, grippy), Vesper GT (balanced), Brute V8 (fast, a handful),
  Nimbus E (electric, quickest off the line), Rook RX (rally hatch, sharpest steering) and Phantom 9 (highest top speed).
- **Autoshop**: seven parts with three levels each (engine, turbo, transmission, tires, suspension, aero kit with a
  spoiler, nitrous), four free tuning sliders (gearing, steering, handling balance, downforce), eight paints and a
  metallic finish.
- **Races**: Harbor Loop (night, tier 1, free entry), Sunset Canyon (dusk, tier 2) and Neon Heights (night, tier 3).
  Rivals get faster and better equipped each tier, so the later series need upgrades. Prizes go down to last place.
- **Music**: five original songs, streamed MP3s in `assets/music/`. The menu and the garage each have their own song,
  and races shuffle the other three. A song carries on across scene changes when the next scene plays it too.

The career is kept in the game's save data (`save` key `career`); **Settings → Reset Career** erases it.

## How it's made

| | |
| --- | --- |
| `scripts/RaceManager.ts` | A race: grid, countdown, laps, positions, camera, HUD (draw2d), pause, results and payout |
| `scripts/CarSim.ts` | Arcade car handling, barriers and car-to-car bumps, and the AI driver |
| `scripts/Tracks.ts` | The racing line: where a car is along the track, curvature, and the AI's speed profile |
| `scripts/TrackData.ts` | Generated: each track's centre line |
| `scripts/Garage.ts`, `CarSelect.ts`, `MainMenu.ts` | The other screens |
| `scripts/MusicPlayer.ts` | Playlists on the music bus that survive scene changes |
| `tools/models.mjs` | Generates the six cars and three tracks (`assets/cars`, `assets/tracks`) |
| `tools/music.mjs` | Synthesizes the soundtrack and encodes it with `lame` |
| `tools/generate.mjs` | Rebuilds everything above plus all six scenes through `messier mcp`'s tools |

To change the generated content, edit the tools and rerun them. The generator replaces the scenes, so changes made to
the scenes in the editor are lost:

```sh
nix shell nixpkgs#nodejs_22 nixpkgs#lame -c node tools/music.mjs   # only when the songs change
nix shell nixpkgs#nodejs_22 -c node tools/generate.mjs
```

For headless play tests, the save flag `autopilot` lets an AI drive your car:

```sh
echo '{"career":{"car":"vesper","money":2500},"autopilot":true}' > /tmp/save.json
node ../messier-engine/scripts/messier.mjs run . --scene "Harbor Loop" --seconds 200 --save /tmp/save.json
```
