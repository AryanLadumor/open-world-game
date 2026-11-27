# West Street multiplayer

1. Extract the ZIP and open a terminal in the extracted folder. With Node.js 20 or newer, run `node server.mjs`. The game and models are included.
2. Open `http://localhost:3000`. Press **Q**, then select **Create room** and **Open second tab**. You should see **2/2** when both tabs join.
3. In each tab, press **Q** as needed to hide the pointer and enable gameplay. Use the usual movement, jump, punch, and kick controls. The other player is labeled above their character.

To play with a friend on the same network, open the **Same network** address printed by the server instead of `localhost`. Create a room there and share **Copy invite** with your friend. Keep the server running for the session. The link needs to point to the same server on both devices.

The two characters share the map and see each other's movement and attack animations. Hit detection, damage, and reactions are outside this build.


framingOffset : to adjust character body left or right

crosshair(syle) : to adjust position of crosshair
