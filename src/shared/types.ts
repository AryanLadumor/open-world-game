export type SeatId = 'RF' | 'LF' | 'RR' | 'LR';

export type ReactionZone = 'head' | 'body' | 'stomach' | 'leg';

export type StrikeClip =
  | 'CrossPunch'
  | 'Uppercut'
  | 'MovePunchA'
  | 'MovePunchB'
  | 'MovePunchC'
  | 'Kick'
  | 'RoundhouseKick'
  | 'FlyingKneePunch';

export type PlayerSlot = 1 | 2;

/** [x, y, z, yaw, speed] */
export type CarState = [number, number, number, number, number];

export interface ContactReport {
  id: number;
  target: string;
  clip: StrikeClip;
  zone: ReactionZone;
  time: number;
}

export interface PlayerState {
  position: [number, number, number];
  yaw: number;
  base: string;
  baseTime: number;
  overlay: string | null;
  overlayTime: number;
  contact: ContactReport | null;
  reactionId: string | null;
  seat: SeatId | null;
  car: CarState | null;
}

export type ServerPlayerSnapshot = Omit<PlayerState, 'contact' | 'car'>;

export interface PeerInfo {
  id: string;
  slot: PlayerSlot;
  state: ServerPlayerSnapshot;
}

export interface ImpactEvent {
  id: string;
  zone: ReactionZone;
  strike: StrikeClip;
  rearImpact: boolean;
  time: number;
  age: number;
  direction: [number, number];
}

export interface RoomSyncResponse {
  slot?: PlayerSlot;
  count?: number;
  peers: PeerInfo[];
  impact?: ImpactEvent | null;
  contactAck?: number;
  requestedSeat?: SeatId | null;
  seat?: SeatId | null;
  car?: CarState | null;
}
