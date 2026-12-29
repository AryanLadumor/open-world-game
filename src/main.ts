import './styles.css';
import * as THREE from 'three';
import type { PlayerState } from './shared/types';
import { CameraController } from './game/camera';
import { CombatSystem } from './game/combat';
import { InputController } from './game/input';
import { startRoomSync } from './game/network';
import { PlayerSystem } from './game/player';
import { SettingsStore, formatBinding } from './game/settings';
import { SettingsMenu } from './game/settingsMenu';
import { VehicleSystem } from './game/vehicle';
import { World } from './game/world';

const settings = new SettingsStore();
const world = new World(settings.values.brightness);
const cameraRig = new CameraController(world.camera);
const combat = new CombatSystem(world);
const vehicle = new VehicleSystem(world);
const clock = new THREE.Clock();

settings.subscribe((next) => {
  world.setBrightness(next.brightness);
});

let player: PlayerSystem;

const settingsMenu = new SettingsMenu(settings, (open) => {
  if (open) {
    input.keys.clear();
    if (player.isAttacking) player.cancelAttack();
  }
});

const input = new InputController(world.renderer.domElement, settings, {
  canTurnPlayer: () => Boolean(player.group) && !vehicle.ride && !settingsMenu.isOpen,
  isMenuBlocking: () => settingsMenu.isOpen || settingsMenu.isListening,
  onMouseTurn: (dx) => {
    if (player.group) player.group.rotation.y -= dx * 0.0032;
  },
  onJump: () => {
    if (player.isAttacking) {
      player.cancelAttack();
      return;
    }
    if (vehicle.ride || combat.isStaggered()) return;
    player.startJump();
  },
  onMoveActionDown: (action) => {
    if (
      player.isAttacking &&
      !player.isMovingAttack &&
      player.currentClip !== 'FlyingKneePunch' &&
      ['forward', 'backward', 'left', 'right'].includes(action)
    ) {
      player.cancelAttack();
    }
  },
  onPrimaryAttack: () => {
    if (!player.group || !world.mapLoaded) return;
    if (vehicle.ride || player.isAttacking || player.isJumping || combat.isStaggered()) return;
    player.startPunch((clip) => combat.beginMelee(clip));
  },
  onSecondaryAttack: () => {
    if (!player.group || !world.mapLoaded) return;
    if (vehicle.ride || player.isAttacking || player.isJumping || combat.isStaggered()) return;
    player.startKick((clip) => combat.beginMelee(clip));
  },
  onSpecialAttack: () => {
    if (!player.group || !world.mapLoaded) return;
    if (vehicle.ride || player.isAttacking || player.isJumping || combat.isStaggered()) return;
    player.startSpecialAttack((clip) => combat.beginMelee(clip));
  },
  onInteractKey: () => {
    const canBoard = !player.isJumping && !player.isAttacking && !combat.isStaggered();
    vehicle.toggleEnterExit(
      player.group,
      player.currentClip,
      input.pointerVisible,
      canBoard,
      () => input.keys.clear(),
      (name) => player.setBaseAction(name),
    );
  },
  onPointerVisibleChange: (visible) => {
    if (visible && player.isAttacking) player.cancelAttack();
    if (!visible && settingsMenu.isOpen) settingsMenu.close();
  },
});

player = new PlayerSystem(world, cameraRig.playerFacing, input);

world.loadStreet(() => {
  player.groundY = world.findGroundHeight(0, 0, 0) ?? 0;
  if (player.group) player.group.position.y = player.groundY;
  vehicle.parkBentley(player.groundY);
});

player.load(
  (finishedAction) => combat.clearHitReaction(finishedAction),
  () => cameraRig.lookAtSpawn(),
);

startRoomSync({
  readState: (): PlayerState | null => {
    if (!player.slot || !player.group || !world.mapLoaded || !player.baseAction) return null;
    player.placeForNetworkSlot();
    const overlay =
      player.isAttacking && player.isMovingAttack ? player.activeAttackClip || null : null;
    return {
      position: player.group.position.toArray() as [number, number, number],
      yaw: (player.group.rotation.y + cameraRig.playerFacing.rotation.y) % (Math.PI * 2),
      base: player.currentClip,
      baseTime: player.baseAction.time,
      overlay,
      overlayTime: overlay ? (player.overlayAction?.time ?? 0) : 0,
      contact: combat.pendingContact,
      reactionId: combat.lastImpactId,
      seat: vehicle.ride?.seat ?? null,
      car: vehicle.getCarState(),
    };
  },
  updateRoom: ({ slot, peers, impact, contactAck, car, requestedSeat, seat }) => {
    if (slot) player.slot = slot;
    vehicle.syncNetwork(
      car,
      peers,
      requestedSeat,
      seat,
      player.group,
      (y) => {
        player.groundY = y;
      },
      () => input.keys.clear(),
      (name) => player.setBaseAction(name),
    );
    combat.acknowledgeContact(contactAck);
    combat.receiveImpact(
      impact,
      Boolean(player.group),
      Boolean(vehicle.ride),
      player.actions,
      () => player.cancelAttack(),
      (name, restart) => player.setBaseAction(name, restart),
    );
    player.syncPeers(peers);
  },
});

function animate(): void {
  requestAnimationFrame(animate);
  const delta = Math.min(clock.getDelta(), 0.05);

  vehicle.resetGrip(player.localMeleeRig);
  const canBoard = !player.isJumping && !player.isAttacking && !combat.isStaggered();
  const interactKeyLabel = formatBinding(settings.values.keybindings.interact);
  vehicle.updateCar(
    delta,
    player.group,
    player.baseAction,
    player.currentClip,
    input.pointerVisible,
    canBoard,
    interactKeyLabel,
    player.peers.values(),
  );

  if (player.group && vehicle.ride) {
    player.resetMovement();
    player.mixer?.update(delta);
    vehicle.updateRide(
      delta,
      player.group,
      cameraRig.playerFacing,
      player.localMeleeRig,
      player.baseAction,
      player.currentClip,
      {
        forward: input.isActionHeld('forward'),
        backward: input.isActionHeld('backward'),
        left: input.isActionHeld('left'),
        right: input.isActionHeld('right'),
      },
      input.pointerVisible,
      (y) => {
        player.groundY = y;
      },
      () => input.keys.clear(),
      (name) => player.setBaseAction(name),
    );
    if (vehicle.ride) {
      vehicle.poseGrip(player.localMeleeRig, vehicle.ride.seat, player.baseAction);
    }
    cameraRig.update(delta, {
      playerRoot: player.group,
      mapLoaded: world.mapLoaded,
      isRiding: true,
      pointerVisible: input.pointerVisible,
      orbitYaw: input.orbitYaw,
      pitch: input.pitch,
      distance: input.distance,
      colliders: vehicle.streetMeshes,
    });
  } else if (player.group) {
    player.updateOnFoot(delta, combat.isStaggered());
    player.groundY = combat.updateKnockback(delta, player.group, player.groundY);
    player.mixer?.update(delta);
    cameraRig.update(delta, {
      playerRoot: player.group,
      mapLoaded: world.mapLoaded,
      isRiding: false,
      pointerVisible: input.pointerVisible,
      orbitYaw: input.orbitYaw,
      pitch: input.pitch,
      distance: input.distance,
      colliders: world.colliders,
    });
  }

  for (const peer of player.peers.values()) {
    const blend = 1 - Math.exp(-22 * delta);
    peer.group.position.lerp(peer.target, blend);
    const angle = peer.yaw - peer.group.rotation.y;
    peer.group.rotation.y += Math.atan2(Math.sin(angle), Math.cos(angle)) * blend;
    vehicle.resetGrip(peer.meleeRig);
    peer.mixer.update(delta);
    if (vehicle.cabin && peer.seat && peer.baseAction) {
      vehicle.swingDoor(peer.seat, vehicle.boardingTime(peer.baseAction));
      vehicle.poseGrip(peer.meleeRig, peer.seat, peer.baseAction);
    }
  }

  combat.updateMelee(
    player.isAttacking,
    player.isMovingAttack,
    player.group,
    player.localMeleeRig,
    player.overlayAction,
    player.baseAction,
    player.peers,
  );
  if (player.group) world.updateSunFollow(player.group.position);
  world.renderer.render(world.scene, world.camera);
}

animate();
addEventListener('resize', () => world.resize());
