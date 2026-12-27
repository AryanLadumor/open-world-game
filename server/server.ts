import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  backHeadHit,
  knockdown,
  reactionClips,
  reactionForHit,
  reactions,
  strikes,
} from '../src/shared/melee.js';
import type {
  CarState,
  ContactReport,
  PlayerSlot,
  PlayerState,
  ReactionZone,
  SeatId,
  ServerPlayerSnapshot,
  StrikeClip,
} from '../src/shared/types.js';

interface RoomPlayer {
  slot: PlayerSlot;
  seen?: number;
  seat?: SeatId | null;
  state?: ServerPlayerSnapshot | null;
  attack?: { clip: StrikeClip; seen: number };
  contactAck?: number;
  lastHit?: number;
  attackLockUntil?: number;
  knockdownUntil?: number;
  impact?: {
    id: string;
    zone: ReactionZone;
    strike: StrikeClip;
    rearImpact: boolean;
    time: number;
    direction: [number, number];
  };
}

interface Room {
  players: Map<string, RoomPlayer>;
  car: CarState | null;
}

const port = Number(process.env.PORT ?? 3000);
const rooms = new Map<string, Room>();
const leaseMs = 90_000;
const idPattern = /^[a-f0-9]{32}$/;
const validSeats: readonly SeatId[] = ['RF', 'LF', 'RR', 'LR'];

const serverDir = path.dirname(fileURLToPath(import.meta.url));
// Works whether compiled to dist-server/server/server.js or run from server/.
const projectRoot = path.resolve(
  serverDir.endsWith(path.join('dist-server', 'server')) ? path.join(serverDir, '..', '..') : path.join(serverDir, '..'),
);
const distDir = path.join(projectRoot, 'dist');

const mimeTypes: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function sendJson(response: ServerResponse, status: number, data: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

function cleanRooms(): void {
  const now = Date.now();
  for (const [roomId, room] of rooms) {
    for (const [playerId, player] of room.players) {
      if (now - (player.seen ?? 0) > leaseMs) room.players.delete(playerId);
    }
    if (room.players.size === 0) rooms.delete(roomId);
  }
}
setInterval(cleanRooms, 5000).unref();

function isBoundedNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 10_000;
}

function isValidClip(name: unknown): name is string {
  return typeof name === 'string' && /^[A-Za-z]{1,24}$/.test(name);
}

function isValidState(state: unknown): state is PlayerState | null {
  if (state === null) return true;
  if (!state || typeof state !== 'object') return false;
  const candidate = state as Record<string, unknown>;
  if (!Array.isArray(candidate.position) || candidate.position.length !== 3) return false;
  if (candidate.seat != null && !validSeats.includes(candidate.seat as SeatId)) return false;
  if (
    candidate.car != null &&
    !(Array.isArray(candidate.car) && candidate.car.length === 5 && candidate.car.every(isBoundedNumber))
  ) {
    return false;
  }

  const contact = candidate.contact;
  const validContact =
    contact == null ||
    (typeof contact === 'object' &&
      Number.isSafeInteger((contact as Record<string, unknown>).id) &&
      ((contact as Record<string, unknown>).id as number) > 0 &&
      typeof (contact as Record<string, unknown>).target === 'string' &&
      idPattern.test((contact as Record<string, unknown>).target as string) &&
      typeof (contact as Record<string, unknown>).clip === 'string' &&
      Object.hasOwn(strikes, (contact as Record<string, unknown>).clip as string) &&
      typeof (contact as Record<string, unknown>).zone === 'string' &&
      Object.hasOwn(reactions, (contact as Record<string, unknown>).zone as string) &&
      Number.isFinite((contact as Record<string, unknown>).time));

  const reactionId = candidate.reactionId;
  return (
    validContact &&
    (reactionId == null || (typeof reactionId === 'string' && reactionId.length <= 64)) &&
    candidate.position.every(isBoundedNumber) &&
    isBoundedNumber(candidate.yaw) &&
    isValidClip(candidate.base) &&
    isBoundedNumber(candidate.baseTime) &&
    (candidate.overlay === null || isValidClip(candidate.overlay)) &&
    isBoundedNumber(candidate.overlayTime)
  );
}

function registerContact(
  room: Room,
  attacker: RoomPlayer,
  attackerId: string,
  contact: ContactReport | null,
  now: number,
): void {
  if (!contact || contact.id <= (attacker.contactAck ?? 0)) return;
  attacker.contactAck = contact.id;
  const victim = room.players.get(contact.target);
  const strike = strikes[contact.clip];
  if (
    !victim?.state ||
    !attacker.state ||
    victim === attacker ||
    victim.seat ||
    attacker.seat ||
    now - (victim.seen ?? 0) > 500 ||
    now < (attacker.attackLockUntil ?? 0) ||
    reactionClips.includes(attacker.state.base) ||
    now < (victim.knockdownUntil ?? 0) ||
    victim.state.base === knockdown.clip ||
    now - (attacker.lastHit ?? -Infinity) < 230 ||
    attacker.attack?.clip !== contact.clip ||
    now - attacker.attack.seen > 450 ||
    contact.time < strike.start ||
    contact.time > strike.end
  ) {
    return;
  }

  const [x, y, z] = attacker.state.position;
  const [targetX, targetY, targetZ] = victim.state.position;
  const dx = targetX - x;
  const dz = targetZ - z;
  const separation = Math.hypot(dx, dz);
  const facingX = Math.sin(attacker.state.yaw);
  const facingZ = Math.cos(attacker.state.yaw);
  if (
    separation > strike.reach + 0.22 ||
    Math.abs(targetY - y) > 1.2 ||
    dx * facingX + dz * facingZ < -0.22
  ) {
    return;
  }

  attacker.lastHit = now;
  const victimForward: [number, number] = [Math.sin(victim.state.yaw), Math.cos(victim.state.yaw)];
  const rearImpact =
    separation > 0.05 && dx * victimForward[0] + dz * victimForward[1] > 0.5 * separation;
  const reaction = reactionForHit(contact.zone, contact.clip, rearImpact);
  victim.attackLockUntil = now + (reaction.durationMs ?? reaction.stun);
  if (reaction === knockdown) victim.knockdownUntil = victim.attackLockUntil;
  victim.impact = {
    id: `${attackerId}:${contact.id}`,
    zone: contact.zone,
    strike: contact.clip,
    rearImpact,
    time: now,
    direction:
      reaction === backHeadHit
        ? victimForward
        : separation > 0.05
          ? [dx / separation, dz / separation]
          : [facingX, facingZ],
  };
}

async function handleRoomSync(
  request: IncomingMessage,
  response: ServerResponse,
  roomId: string,
): Promise<void> {
  let raw = '';
  for await (const chunk of request) {
    raw += chunk;
    if (raw.length > 2048) return sendJson(response, 413, { error: 'Update too large' });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return sendJson(response, 400, { error: 'Invalid update' });
  }

  const parsed = body as { playerId?: unknown; state?: unknown; leave?: unknown } | null;
  if (typeof parsed?.playerId !== 'string' || !idPattern.test(parsed.playerId)) {
    return sendJson(response, 400, { error: 'Invalid player ID' });
  }
  const { playerId, state, leave } = parsed;

  let room = rooms.get(roomId);
  if (leave === true) {
    room?.players.delete(playerId);
    if (room && room.players.size === 0) rooms.delete(roomId);
    return sendJson(response, 200, { left: true });
  }

  if (!isValidState(state)) return sendJson(response, 400, { error: 'Invalid player state' });

  if (!room) {
    if (rooms.size >= 100) return sendJson(response, 503, { error: 'Room server is busy' });
    room = { players: new Map(), car: null };
    rooms.set(roomId, room);
  }

  let player = room.players.get(playerId);
  if (!player) {
    if (room.players.size >= 2) return sendJson(response, 409, { error: 'This room is full' });
    const slot: PlayerSlot = [...room.players.values()].some((other) => other.slot === 1) ? 2 : 1;
    player = { slot };
    room.players.set(playerId, player);
  }

  const now = Date.now();
  player.seen = now;
  if (state) {
    const { contact, car, seat, ...snapshot } = state;
    const previousSeat = player.seat;
    if (!seat) {
      player.seat = null;
    } else if (
      !previousSeat &&
      now >= (player.attackLockUntil ?? 0) &&
      ![...room.players.values()].some((other) => other.seat === seat)
    ) {
      const [x, , z, , speed] = room.car ?? [3.15, 0, 5.6, 0, 0];
      if (Math.abs(speed) < 0.2 && Math.hypot(state.position[0] - x, state.position[2] - z) < 3) {
        player.seat = seat;
      }
    }
    if (previousSeat === 'RF' && car && player.seat === 'RF') room.car = car;
    if (previousSeat === 'RF' && !player.seat && room.car) room.car[4] = 0;

    player.state = { ...snapshot, seat: player.seat ?? null };
    const attackClip = state.overlay ?? state.base;
    if (Object.hasOwn(strikes, attackClip)) {
      player.attack = { clip: attackClip as StrikeClip, seen: now };
    }
    registerContact(room, player, playerId, contact, now);
  } else {
    player.state = null;
  }

  const peers = [...room.players.entries()]
    .filter(([id, other]) => id !== playerId && other.state)
    .map(([id, other]) => ({ id, slot: other.slot, state: other.state as ServerPlayerSnapshot }));

  const impact =
    player.impact && (now - player.impact.time < 1400 || now < (player.attackLockUntil ?? 0))
      ? { ...player.impact, age: now - player.impact.time }
      : null;

  if (room.car && ![...room.players.values()].some((other) => other.seat === 'RF')) {
    room.car[4] = 0;
  }

  sendJson(response, 200, {
    slot: player.slot,
    count: room.players.size,
    peers,
    impact,
    contactAck: player.contactAck ?? 0,
    requestedSeat: state?.seat ?? null,
    seat: player.seat ?? null,
    car: room.car ?? null,
  });
}

function resolveStaticFile(pathname: string): string | null {
  const requested = pathname === '/' ? '/index.html' : pathname;
  let decoded: string;
  try {
    decoded = decodeURIComponent(requested);
  } catch {
    return null;
  }
  const normalized = path.normalize(decoded).replace(/^(\.\.(\/|\\|$))+/, '');
  const fullPath = path.resolve(distDir, `.${path.sep}${normalized}`);
  if (fullPath !== distDir && !fullPath.startsWith(`${distDir}${path.sep}`)) return null;
  return fullPath;
}

const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    const roomMatch = /^\/api\/rooms\/([a-f0-9]{32})$/.exec(pathname);
    if (roomMatch && request.method === 'POST') {
      return await handleRoomSync(request, response, roomMatch[1]);
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return sendJson(response, 404, { error: 'Not found' });
    }

    const filePath = resolveStaticFile(pathname);
    if (!filePath) return sendJson(response, 404, { error: 'Not found' });

    let info;
    try {
      info = await stat(filePath);
    } catch {
      return sendJson(response, 404, { error: 'Not found' });
    }
    if (!info.isFile()) return sendJson(response, 404, { error: 'Not found' });

    const ext = path.extname(filePath).toLowerCase();
    const contentType = mimeTypes[ext] ?? 'application/octet-stream';
    response.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': info.size,
      'Cache-Control': 'no-cache',
    });
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    const stream = createReadStream(filePath);
    response.once('close', () => stream.destroy());
    stream.on('error', () => response.destroy());
    stream.pipe(response);
  } catch (error) {
    if (!response.headersSent && !response.destroyed) {
      sendJson(response, 500, { error: 'Server error' });
    } else {
      response.destroy();
    }
    console.error(error instanceof Error ? error.message : error);
  }
});

server.listen(port, process.env.HOST ?? '0.0.0.0', () => {
  const address = server.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;
  console.log(`West Street is running at http://localhost:${boundPort}`);
  let interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>;
  try {
    interfaces = networkInterfaces();
  } catch {
    return;
  }
  for (const addresses of Object.values(interfaces)) {
    if (!addresses) continue;
    for (const entry of addresses) {
      if (!entry.internal && entry.family === 'IPv4') {
        console.log(`Same network: http://${entry.address}:${boundPort}`);
      }
    }
  }
});
