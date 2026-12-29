import type { SeatId, StrikeClip } from '../shared/types';

export const ASSET_PATHS = {
  street: '/assets/west_street.glb',
  remy: '/assets/remy.glb',
  bentley: '/assets/bentley.glb',
} as const;

export const EXTRA_ANIMATION_PATHS = {
  StartWalking: '/assets/animations/StartWalking.fbx',
  StopWalking: '/assets/animations/StopWalking.fbx',
  RunToStop: '/assets/animations/RunToStop.fbx',
  WalkingBackward: '/assets/animations/WalkingBackward.fbx',
  FlyingKneePunch: '/assets/animations/FlyingKneePunch.fbx',
  KickToTheGroin: '/assets/animations/KickToTheGroin.fbx',
} as const;

export const STANDING_UP_ANIMATION_PATH = '/assets/animations/StandingUp.fbx';

export const WORLD_CONFIG = {
  skyColor: '#cde7f0',
  fogNear: 70,
  fogFar: 190,
  streetScale: 0.1,
  streetPosition: [-67, -2.15, 58.2] as const,
  exposure: 1.0,
  shadowMapSize: 2048,
  shadowBounds: 24,
  sunOffset: [-16, 32, 20] as const,
  shadowNear: 1,
  shadowFar: 120,
  shadowBias: -0.0005,
  shadowNormalBias: 0.03,
} as const;

// Remy's 1.38-unit model represents a 1.75 m adult.
export const PLAYER_HEIGHT = 1.38;
export const REAL_ADULT_HEIGHT_M = 1.75;

// Negative turns right, positive turns left.
export const BODY_YAW_DEGREES = -5;

export const CAMERA_CONFIG = {
  fov: 55,
  near: 0.05,
  far: 250,
  initialPitch: 0.16,
  initialDistance: 4,
  minDistance: 1.8,
  maxDistance: 18,
  framingOffsetScale: 0.22,
} as const;

export const MOVEMENT_CONFIG = {
  // Ground speeds calibrated to Remy's measured stride distances (no foot slipping).
  walkSpeed: 1.35,
  backwardSpeed: 0.95,
  strafeWalkSpeed: 1.3,
  runSpeed: 3.6,
  runBackwardSpeed: 2.55,
  strafeRunSpeed: 3.65,
  walkAccel: 9.0,
  runAccel: 7.5,
  decel: 6.5,
  turnRate: 11.0,
  turnAnimThresholdDeg: 10,
  turnAnimHoldMs: 320,
  turnAnimResetMs: 160,
  jumpHeight: 0.95,
} as const;

// Measured zero-slip speeds (game units/sec at 1.0× playback) for each locomotion clip.
export const NATURAL_CLIP_SPEEDS: Readonly<Record<string, number>> = {
  Walk: 1.193,
  LowerWalk: 1.193,
  WalkLeft: 1.238,
  LowerWalkLeft: 1.238,
  WalkRight: 1.238,
  LowerWalkRight: 1.238,
  Backward: 0.91,
  LowerBackward: 0.91,
  Run: 3.084,
  LowerRun: 3.084,
  RunLeft: 3.178,
  LowerRunLeft: 3.178,
  RunRight: 3.178,
  LowerRunRight: 3.178,
  RunBackward: 2.357,
  LowerRunBackward: 2.357,
  StrafeLeft: 3.178,
  StrafeRight: 3.178,
};

// Transition timing for the Mixamo start/stop clips (in clip seconds).
export const TRANSITION_CLIPS = {
  startWalkEntry: 0.5,
  startWalkExit: 1.55,
  stopWalkEntry: 0.9,
  stopWalkExit: 2.05,
  runToStopEntry: 0.0,
  runToStopExit: 0.55,
} as const;

export const BENTLEY_SPAWN = {
  x: 3.15,
  z: 5.6,
  yaw: Math.PI + 0.42,
} as const;

export const SEAT_NAMES: readonly SeatId[] = ['RF', 'LF', 'RR', 'LR'];
export const VEHICLE_CLIPS: readonly string[] = ['EnteringCar', 'Driving', 'ExitingCar'];

export const STANDING_PUNCHES: readonly StrikeClip[] = ['CrossPunch', 'Uppercut'];
export const KICKS: readonly StrikeClip[] = ['Kick', 'RoundhouseKick'];
export const MOVING_PUNCHES: readonly StrikeClip[] = ['MovePunchA', 'MovePunchB', 'MovePunchC'];
export const SPECIAL_ATTACKS: readonly StrikeClip[] = ['FlyingKneePunch'];

export const CLIP_SPEEDS: Readonly<Record<string, number>> = {
  Idle: 1,
  StartWalking: 1.15,
  StopWalking: 1.05,
  RunToStop: 1.0,
  Walk: 1.13,
  Run: 1.17,
  WalkLeft: 1.05,
  WalkRight: 1.05,
  RunLeft: 1.15,
  RunRight: 1.15,
  StrafeLeft: 1.15,
  StrafeRight: 1.15,
  Backward: 1.04,
  RunBackward: 1.08,
  LowerWalk: 1.13,
  LowerRun: 1.17,
  LowerWalkLeft: 1.05,
  LowerWalkRight: 1.05,
  LowerRunLeft: 1.15,
  LowerRunRight: 1.15,
  LowerBackward: 1.04,
  LowerRunBackward: 1.08,
  TurnLeft: 1.5,
  TurnRight: 1.5,
  MoveJump: 1.4,
  CrossPunch: 2.2,
  Uppercut: 1.9,
  Kick: 2,
  RoundhouseKick: 2.2,
  FlyingKneePunch: 1.25,
  KickToTheGroin: 1.0,
  MovePunchA: 1.5,
  MovePunchB: 1.5,
  MovePunchC: 1.5,
};

export const STATE_LABELS: Readonly<Record<string, string>> = {
  Idle: 'Ready to move',
  StartWalking: 'Walking',
  StopWalking: 'Stopping',
  RunToStop: 'Stopping',
  Walk: 'Walking',
  Run: 'Running',
  WalkLeft: 'Walking left',
  WalkRight: 'Walking right',
  RunLeft: 'Running left',
  RunRight: 'Running right',
  StrafeLeft: 'Moving left',
  StrafeRight: 'Moving right',
  Backward: 'Moving backward',
  RunBackward: 'Running backward',
  LowerWalk: 'Walking',
  LowerRun: 'Running',
  LowerWalkLeft: 'Walking left',
  LowerWalkRight: 'Walking right',
  LowerRunLeft: 'Running left',
  LowerRunRight: 'Running right',
  LowerBackward: 'Moving backward',
  LowerRunBackward: 'Running backward',
  TurnLeft: 'Turning left',
  TurnRight: 'Turning right',
  MoveJump: 'Jumping',
  CrossPunch: 'Cross punch',
  Uppercut: 'Uppercut',
  Kick: 'Kick',
  RoundhouseKick: 'Roundhouse kick',
  FlyingKneePunch: 'Flying knee punch',
  HeadHit: 'Head hit',
  BackHeadHit: 'Hit from behind',
  BodyHit: 'Chest hit',
  BigKidneyHit: 'Stomach hit',
  KickToTheGroin: 'Groin hit',
  LegHit: 'Leg hit',
  Knockdown: 'Knocked down',
  EnteringCar: 'Entering Bentley',
  ExitingCar: 'Exiting Bentley',
  Driving: 'Driving · W/S · A/D to steer',
  Passenger: 'Passenger',
};
