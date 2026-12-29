import type { SeatId, StrikeClip } from '../shared/types';

export const ASSET_PATHS = {
  street: '/assets/west_street.glb',
  remy: '/assets/remy.glb',
  bentley: '/assets/bentley.glb',
} as const;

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
  walkSpeed: 3.1,
  runSpeed: 6,
  backwardSpeed: 2.6,
  jumpHeight: 0.95,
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

export const CLIP_SPEEDS: Readonly<Record<string, number>> = {
  Idle: 1,
  Walk: 1.25,
  Run: 1.2,
  WalkLeft: 1.25,
  WalkRight: 1.25,
  RunLeft: 1.2,
  RunRight: 1.2,
  StrafeLeft: 1,
  StrafeRight: 1,
  Backward: 0.78,
  RunBackward: 1.2,
  LowerWalk: 1.25,
  LowerRun: 1.2,
  LowerWalkLeft: 1.25,
  LowerWalkRight: 1.25,
  LowerRunLeft: 1.2,
  LowerRunRight: 1.2,
  LowerBackward: 0.78,
  LowerRunBackward: 1.2,
  TurnLeft: 1.5,
  TurnRight: 1.5,
  MoveJump: 1.4,
  CrossPunch: 2.2,
  Uppercut: 1.9,
  Kick: 2,
  RoundhouseKick: 2.2,
  MovePunchA: 1.5,
  MovePunchB: 1.5,
  MovePunchC: 1.5,
};

export const STATE_LABELS: Readonly<Record<string, string>> = {
  Idle: 'Ready to move',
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
  HeadHit: 'Head hit',
  BackHeadHit: 'Hit from behind',
  BodyHit: 'Chest hit',
  BigKidneyHit: 'Stomach hit',
  LegHit: 'Leg hit',
  Knockdown: 'Knocked down',
  EnteringCar: 'Entering Bentley',
  ExitingCar: 'Exiting Bentley',
  Driving: 'Driving · W/S · A/D to steer',
  Passenger: 'Passenger',
};
