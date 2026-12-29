# Project File Guide (Plain English)

This file explains every file and folder in our game project in simple English so you can always tell what each piece does without reading any code.

---

## Top-Level Files

- **index.html** — The main webpage people open in their browser. It holds the screen layout (the top-left status badge, the top-right mode pill and **Settings** button, the multiplayer room box, the semi-transparent Settings panel, the aiming crosshair, the "enter car" prompt, and the error screen).
- **package.json** — The project's ID card and shortcut list. It lists the free tools our game uses (like Three.js for 3D graphics, Vite for packaging, and TypeScript for checking mistakes) and the commands to run or build the game (`dev`, `typecheck`, `build`, `start`).
- **package-lock.json** — An automatic receipt created when installing tools. It makes sure everyone installs the exact same versions of every tool. Do not edit this by hand.
- **tsconfig.json** — The rulebook that tells TypeScript how to check the **browser game** files for mistakes.
- **tsconfig.server.json** — The rulebook that tells TypeScript how to check and build the **multiplayer server** files.
- **vite.config.ts** — Settings for Vite (the tool that packs our game into fast website files and gives live previews while we work). It also tells the preview window to send multiplayer room requests to our local server.
- **.gitignore** — A list telling Git which folders are temporary or auto-generated (like downloaded tools and built output) so we don't save junk into our project history.
- **LOCAL-MULTIPLAYER.md** — Quick instructions on how to start the game, join a room with a friend, drive the Bentley, fight, and notes on where to tweak camera/crosshair/character turning.
- **FILE-GUIDE.md** — This guide! We will keep it updated whenever we add or remove a file.

---

## `src/` — The Browser Game (What Players See and Control)

- **src/main.ts** — The game's conductor. It connects all the other parts together, starts loading the street and character, joins multiplayer rooms, and runs the loop that updates everything every frame.
- **src/styles.css** — Controls how the on-screen interface looks (colors, boxes, fonts, hiding the mouse cursor while playing, and the position/shape of the aiming crosshair).
- **src/vite-env.d.ts** — A tiny one-line helper file that tells TypeScript it's okay to load CSS and web assets through Vite.

### `src/game/` — Individual Game Systems

- **src/game/config.ts** — The control panel of numbers and labels. Holds speeds (walk, run, backward, jump), camera distance/angle, character turn angle, where the Bentley parks, file paths for the 3D models, animation speeds, and the friendly status messages shown on screen.
- **src/game/world.ts** — Sets up the 3D stage: the sky, fog, lights, shadows, and the screen renderer. It loads the West Street map and answers basic questions like "where is the ground here?" and "is there a wall blocking this step?"
- **src/game/input.ts** — Listens to everything the player presses or moves: keyboard keys, mouse movement, mouse clicks, scroll wheel zoom, toggling the mouse pointer with **Q**, and locking the mouse pointer inside the window while playing.
- **src/game/animations.ts** — Prepares the character's movement clips so they play cleanly. It loads and adapts the extra Mixamo movement clips (`StartWalking`, `StopWalking`, `RunToStop`, `WalkingBackward`) onto Remy's skeleton with flat feet and smooth blends, builds a relaxed passenger pose, and splits the upper body from the legs so you can punch while moving.
- **src/game/locomotion.ts** — Reusable smooth ground movement math (soft acceleration, coasting to a stop, curved direction changes, wall/car sliding, and matching leg playback speed to ground speed so feet don't slip). Built so your player, other players, and future NPCs can all share the exact same smooth movement.
- **src/game/player.ts** — Handles both *your* character (Remy) and *other players* in the room: loading the 3D model, walking/running/jumping, starting punches and kicks, switching animations smoothly, placing Player 2 at the second spawn spot, and drawing the floating "Player 1 / Player 2" name tag.
- **src/game/camera.ts** — Controls the camera floating behind your shoulder. It follows smoothly, shifts slightly to the right so you can see ahead, pulls closer automatically if a wall gets behind you, and hides the crosshair when you're in a car or free-look mode.
- **src/game/combat.ts** — Handles punching and kicking hits: checking whether a fist or foot actually reached another player without passing through a wall, sending the hit to the server, playing hit/knockdown/stumble reactions, briefly stunning the player who got hit, and showing the hit message on screen.
- **src/game/vehicle.ts** — Everything about the Bentley car: loading and parking it, swinging the four doors open and shut, making the character's hand reach out and grab the door handle, letting up to four players sit inside (front-right drives, the others ride), driving with **W/S/A/D** without clipping through walls, showing the "Press F" prompt, and matching the car's position across players.
- **src/game/network.ts** — Powers the multiplayer room box on screen ("Create room", "Copy invite", "Open second tab"). It sends your position/actions to the server every split second, receives the other player's updates, and notifies the server when you leave the page.
- **src/game/settings.ts** — Stores and saves the player's personal settings in the browser automatically: mouse sensitivity, brightness, invert mouse Y, and custom keybindings (plus checks to stop two actions from sharing the same key and keeps **Q** locked).
- **src/game/settingsMenu.ts** — Runs the semi-transparent **Settings** popup window with its two tabs (**Controls & Display** and **Keybindings**), listens for new keys or mouse buttons, shows warnings if a key is already used, handles **Esc** closing/cancelling, and runs the **Reset to defaults** button.

### `src/shared/` — Rules Shared Between Browser and Server

- **src/shared/melee.ts** — The single source of truth for fighting rules (which limb punches/kicks, when a hit counts, reach distance, body target zones like head/chest/stomach/leg, and which hit reaction plays). Both the player's browser and the server read this same file so they always agree.
- **src/shared/types.ts** — A dictionary of the exact shapes of data sent between the browser and the server (player position, animation name, hit reports, car seat, car position, etc.) so TypeScript catches mismatches before the game even runs.

---

## `server/` — The Multiplayer Server

- **server/server.ts** — The behind-the-scenes referee that runs on Node.js. It hands the website files and 3D models to browsers, creates and cleans up 2-player rooms, checks that incoming player updates make sense, double-checks punches/kicks so they match timing and distance, decides who gets each Bentley seat, and shares the car's position with both players.

---

## `public/` — Files Served As-Is (3D Models)

- **public/assets/west_street.glb** — The 3D model of the street map (roads, buildings, sidewalks).
- **public/assets/remy.glb** — The 3D model of the Remy character along with all of his animations (walk, run, jump, punches, kicks, hit reactions, entering/driving/exiting the car).
- **public/assets/bentley.glb** — The 3D model of the Bentley car, including its four separate doors.
- **public/assets/animations/** — Extra Mixamo movement animation files (downloaded without skin) loaded onto Remy and future characters:
  - **StartWalking.fbx** — Soft first step when starting to walk forward from standing still.
  - **StopWalking.fbx** — Natural foot-plant stop when releasing the walk key.
  - **RunToStop.fbx** — Natural braking step when stopping from a forward run.
  - **WalkingBackward.fbx** — Dedicated calm backward walking loop (replaces the old slowed-down backward run).
  - **FlyingKneePunch.fbx** — Flying knee leap & follow-up punch combo triggered with **W + Shift + E** (rebindable as Special attack in Settings).
  - **KickToTheGroin.fbx** — Hit reaction played when a normal kick lands on the stomach, lower torso, or legs.
  - **StandingUp.fbx** — Stand-up clip automatically aligned and stitched onto the end of **KickToTheGroin** so the character falls and stands back up seamlessly in one motion.

---

## Auto-Generated Folders (Ignored by Git)

These folders are created automatically when you install tools or build the game. You never need to edit anything inside them:

- **node_modules/** — Downloaded copies of the free tools listed in `package.json` (Three.js, Vite, TypeScript, etc.).
- **dist/** — The finished, website-ready version of the browser game built by Vite (this is what visitors' browsers actually load).
- **dist-server/** — The runnable JavaScript version of `server/server.ts` and shared files built by TypeScript (this is what `npm start` runs).
