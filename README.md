# HIGH JIB — Tower Crane Operator

An endless, realistic **tower crane operator simulator** for your phone (and desktop), built to be hosted for free on **GitHub Pages**.

You sit in the cab at the top of a tower crane on a randomly generated construction site: a skyscraper, twin towers, residential towers, an apartment estate, a business park, a riverside hotel, a multi-storey car park or a distribution centre — in the city centre, midtown, the suburbs, on the waterfront, in the docklands or in the old town. The banksman talks you through every lift on the radio. Sling it, take the weight, swing it, land it, slack off, unhook — and watch the building rise floor by floor. When the project tops out, the crane moves to a new site. There are no levels and no ending.

## Features

**The crane**
- Detailed flat-top (and hammerhead) tower crane: lattice mast with internal ladder, slewing unit, triangular lattice jib, counter-jib with counterweights, rotating hoist winch drum, trolley with maintenance basket, 4-fall hoist ropes, hook block with chevrons and safety latch, anemometer, aircraft warning lights, jib floodlights.
- Realistic drives: ramped slew/trolley/hoist speeds, load-dependent hoist speed, limit switches with slow-down zones, emergency stop.
- **Load moment indicator (LMI)**: capacity falls with radius (load chart on the cab pillar); pre-warning at 90%, hoist-up and trolley-out cut-outs at 100%.
- **Physics**: the hook and load are a pendulum on an elastic rope. Loads swing, bounce, spin on the swivel and get pushed by the wind. Slack rope, "taking the weight", side-pull detection and collisions are all modelled.
- **Rigging**: 4- and 2-leg chain slings with individual links, coloured webbing round slings, wire rope slings, pallet forks and the concrete skip's bail.
- **Crane height that grows with the job**: the crane is erected only as tall as the work needs, then climbs as the building rises. A wagon brings mast sections; land each one on the climbing frame and the climbing gang jacks the crane up a section. Mast ties appear when it's close to a building.
- **Set the height yourself** in *Menu → Site → Crane height*: a side view shows the crane against the buildings, the hook's reach and the working level. Raise it a section at a time, or climb it down (you then lift the spare section to the yard, and the next climb reuses it). Auto-climb can be switched off; the crane still climbs if it can't reach the work.
- Three cranes to earn (HJ 150, HJ 280, HJ 420 hammerhead) and five liveries.

**The cab**
- First-person seat with glass front, floor and roof windows, armrest master-switch joysticks that move with your input, a live LMI screen, a hook-camera monitor, a wiper that runs in the rain, raindrops on the glass, a load chart plate, a radio, a fire extinguisher and a hi-vis on the hook.
- Look anywhere by dragging, pinch to zoom, auto **hook tracking**, a picture-in-picture **hook camera**, and site and full-screen hook views.

**The work**
- About 35 load types: rebar bundles and column cages, mesh, formwork panels and table forms, column forms, steel beams, precast walls, stairs, hollow-core planks and balconies, pallets of blocks, bricks and cement, sand bulk bags, glass stillages, curtain-wall units, AHUs, generators, water tanks, site cabins, containers, a mini digger, mast sections and more.
- **Concrete pours**: pick up the skip, land it at the ready-mix truck (drum spinning, chute swinging), then hold it over the pour while the gang open the gate. On slab pours the pour point moves, so you have to track it.
- Wagons deliver materials through one-way gates. Unload them to the laydown or straight up to the deck.
- Buildings rise stage by stage: rebar cages, then column forms, then poured columns and core, then falsework, plywood deck, rebar mats and the slab pour. Above that come edge protection, climbing screens, scaffolding, builder's hoists, loading bays, facades and roof plant, finishing with a topping-out tree.
- Safety rules: sound the horn before swinging over people, never side-pull, mind the wind (winded off over 72 km/h), and don't hit things. The site keeps a "days without an accident" board.
- Scoring: precision, smoothness and speed, with star ratings, pay, XP, 7 operator grades, 27 achievements and an upgrade shop (anti-sway control, hook laser, LED floods, air horn, coffee machine, bobblehead…).

**Projects and options**
- Nine project types, six neighbourhoods and a building-height slider (2 to 70 storeys depending on the project) in the New site dialog. Every site is generated from a seed you can share.
- Difficulty (easy, normal, hard: landing accuracy, wind strength, swing help and pay), joystick size, inverted look, and snow as well as rain, fog, wind and storms.

**The world**
- A procedural city with textured buildings, shopfronts, streets with markings, traffic that stops at working traffic lights, street lights, parks, a waterfront with boats, other tower cranes on the skyline and seagulls that perch on your jib.
- Full day/night cycle with sunrise and sunset, stars and moon, and lit windows at night. Dynamic weather: clear, cloud, rain, fog, gusty wind and thunderstorms with lightning.
- Workers in hi-vis with walk cycles, slinging and guiding poses, and proper crane **hand signals**.
- Banksman radio with a spoken voice (your device's text-to-speech), directional callouts and site banter.
- All graphics are generated in code and all sound is synthesised with the Web Audio API. There are no asset files.

**The tech**
- three.js, plain ES modules, no build step.
- Installable PWA: add it to your home screen to play fullscreen and offline.
- Auto quality: picks a preset for your device, then steps down (hook-camera rate, resolution, shadows) if the frame rate drops. Shadows and the hook camera only redraw when something moves; night-only lights are added at dusk. Low/medium/high presets and a resolution setting are in Settings.
- Touch joysticks (floating, optional 5-notch stepped mode with haptics), keyboard and gamepad.
- Saves automatically to the device.

## Controls

| | Touch | Keyboard | Gamepad |
|---|---|---|---|
| Slew | Left stick ↔ | A / D | Left stick ↔ |
| Trolley out / in | Left stick ↕ | W / S | Left stick ↕ |
| Hoist / lower | Right stick ↕ | R / F | Right stick ↕ |
| Look | Drag the screen | Q / E, mouse drag | Right stick ↔, D-pad |
| Zoom | Pinch | Mouse wheel | LB / RB |
| Fine (30% speed) | FINE | hold Shift or P | B |
| Horn | HORN | Space | A |
| Hook camera | CAM | H | X |
| Change view | VIEW | C | Y |
| Hook tracking | TRACK | T | – |
| Emergency stop | E-STOP | X | – |
| Menu / map | ☰ | Esc / M | Start / Back |

Turn on **Realistic hoist lever** in Settings to make the right stick work like a real master switch (push forward to lower).

## Host it on GitHub Pages

1. Create a new repository on GitHub (for example `high-jib`).
2. Upload everything in this folder to the repository root. With git:
   ```bash
   git remote add origin https://github.com/YOUR-USERNAME/high-jib.git
   git push -u origin main
   ```
   Or drag and drop the files on the repository page ("Add file → Upload files").
3. In the repository go to **Settings → Pages**. Under **Build and deployment** choose **Deploy from a branch**, pick **main** and **/ (root)**, then press **Save**.
4. After a minute your game is live at `https://YOUR-USERNAME.github.io/high-jib/`.

The empty `.nojekyll` file tells GitHub Pages to serve the files as they are.

### Play it like an app on your phone
- **Android (Chrome)**: open the link, then ⋮ menu → *Add to Home screen* / *Install app*.
- **iPhone (Safari)**: open the link, then Share → *Add to Home Screen*.

It then launches fullscreen in landscape and works offline.

### Updating the game later
Phones that installed the game cache it for offline play. After you change files, bump `VERSION` in `sw.js` (e.g. `highjib-v1.1.1`). Players get the new version the next time they open the game.

### Run it locally
Any static web server works, for example:
```bash
python3 -m http.server 8000
```
Then open http://localhost:8000. Opening `index.html` directly from disk will not work, because browsers block ES modules on `file://`.

## Project layout

```
index.html            page, HUD and menus markup
css/style.css         all UI styling (mobile-first, safe-area aware)
js/main.js            bootstrap, loading screen, service worker registration
js/game/              game loop, jobs, loads, radio/banksman, career, autopilot
js/crane/             crane model + drives, cab, hook physics and rigging
js/world/             sky/lighting, weather, city, site generator, buildings, vehicles, workers, birds
js/ui/                HUD, menus, site map
js/core/              geometry merging, procedural textures, input, audio, maths
js/vendor/            three.js (MIT)
sw.js, manifest.webmanifest, icons/   offline + install support
```

Debug helpers: add `?debug=1` to the URL to get `window.__hj` in the console. Press **B** to toggle an autopilot that runs the jobs for you.

## Credits
- Built with [three.js](https://threejs.org) (MIT licence, see `js/vendor/THREE-LICENSE.txt`).
- Everything else, including models, textures and sounds, is procedurally generated by the game's own code.

*This is a game. Real crane operation requires proper training, certification and site-specific lift plans.*
