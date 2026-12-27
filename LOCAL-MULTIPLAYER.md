# West Street multiplayer

1. Open a terminal in this folder. With Node.js 20 or newer, run `npm install` (first time only), then `npm run build` and `npm start`. The game and models are included.
2. Open `http://localhost:3000`. Press **Q**, then select **Create room** and **Open second tab**. You should see **2/2** when both tabs join.
3. In each tab, press **Q** as needed to hide the pointer and enable gameplay. Use the usual movement, jump, punch, and kick controls. The other player is labeled above their character.

For active development with live reload, run `npm start` in one terminal (for the multiplayer room server) and `npm run dev` in a second terminal, then open `http://localhost:5173`.

To play with a friend on the same network, open the **Same network** address printed by the server instead of `localhost`. Create a room there and share **Copy invite** with your friend. Keep the server running for the session. The link needs to point to the same server on both devices.

Walk up to a free Bentley door and press **F** to enter. The front-right seat has the steering wheel. **W/S** drive forward and reverse, and **A/D** steer. Release the movement keys to stop, then press **F** to get out. The other doors are for passengers.

Punches and kicks connect during the striking part of the animation. Head, chest, and stomach hits play their own reactions in both tabs. A kick from behind makes the target stumble forward. Other kicks to the stomach or legs knock the target down, then they stand back up. Hits interrupt attacks and block punches and kicks until the reaction ends. Close the distance and face the other player to land a hit.


framingOffsetScale (in src/game/config.ts) : to adjust character body left or right

#crosshair (in src/styles.css) : to adjust position of crosshair

BODY_YAW_DEGREES (in src/game/config.ts) : for spinning character
