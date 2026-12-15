import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {createServer} from 'node:http';
import {networkInterfaces} from 'node:os';
import {backHeadHit, knockdown, reactionClips, reactionForHit, reactions, strikes} from './dist/melee.mjs';

const port = Number(process.env.PORT ?? 3000);
const rooms = new Map();
const lease = 90_000;
const idPattern = /^[a-f0-9]{32}$/;
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/scene.js', ['scene.js', 'text/javascript; charset=utf-8']],
  ['/melee.mjs', ['melee.mjs', 'text/javascript; charset=utf-8']],
  ['/assets/remy.glb', ['assets/remy.glb', 'model/gltf-binary']],
  ['/assets/bentley.glb', ['assets/bentley.glb', 'model/gltf-binary']],
  ['/assets/west_street.glb', ['assets/west_street.glb', 'model/gltf-binary']],
]);

function send(response, status, data) {
  response.writeHead(status, {'Content-Type':'application/json', 'Cache-Control':'no-store'});
  response.end(JSON.stringify(data));
}

function cleanRooms() {
  const now = Date.now();
  for (const [roomId, players] of rooms) {
    for (const [playerId, player] of players) {
      if (now - player.seen > lease) players.delete(playerId);
    }
    if (players.size === 0) rooms.delete(roomId);
  }
}
setInterval(cleanRooms, 5000).unref();

function validState(state) {
  if (state === null) return true;
  if (!state || !Array.isArray(state.position) || state.position.length !== 3) return false;
  const bounded = value => Number.isFinite(value) && Math.abs(value) < 10_000;
  const validClip = name => typeof name === 'string' && /^[A-Za-z]{1,24}$/.test(name);
  const {contact, reactionId} = state;
  if (state.seat != null && !['RF','LF','RR','LR'].includes(state.seat)) return false;
  if (state.car != null && !(Array.isArray(state.car) && state.car.length === 5 && state.car.every(bounded))) return false;
  const validContact = contact == null || (
    Number.isSafeInteger(contact.id) && contact.id > 0 && idPattern.test(contact.target ?? '')
    && Object.hasOwn(strikes, contact.clip) && Object.hasOwn(reactions, contact.zone)
    && Number.isFinite(contact.time)
  );
  return validContact && (reactionId == null || typeof reactionId === 'string' && reactionId.length <= 64)
    && state.position.every(bounded) && bounded(state.yaw) && validClip(state.base)
    && bounded(state.baseTime) && (state.overlay === null || validClip(state.overlay))
    && bounded(state.overlayTime);
}

function registerContact(players, attacker, attackerId, contact, now) {
  if (!contact || contact.id <= (attacker.contactAck ?? 0)) return;
  attacker.contactAck = contact.id;
  const victim = players.get(contact.target);
  const strike = strikes[contact.clip];
  if (!victim?.state || victim === attacker || victim.seat || attacker.seat || now - victim.seen > 500
    || now < (attacker.attackLockUntil ?? 0) || reactionClips.includes(attacker.state.base)
    || now < (victim.knockdownUntil ?? 0) || victim.state.base === knockdown.clip
    || now - (attacker.lastHit ?? -Infinity) < 230
    || attacker.attack?.clip !== contact.clip || now - attacker.attack.seen > 450
    || contact.time < strike.start || contact.time > strike.end) return;

  const [x, y, z] = attacker.state.position;
  const [targetX, targetY, targetZ] = victim.state.position;
  const dx = targetX - x;
  const dz = targetZ - z;
  const separation = Math.hypot(dx, dz);
  const facingX = Math.sin(attacker.state.yaw);
  const facingZ = Math.cos(attacker.state.yaw);
  if (separation > strike.reach + .22 || Math.abs(targetY - y) > 1.2
    || dx * facingX + dz * facingZ < -.22) return;

  attacker.lastHit = now;
  const victimForward = [Math.sin(victim.state.yaw), Math.cos(victim.state.yaw)];
  const rearImpact = separation > .05
    && dx * victimForward[0] + dz * victimForward[1] > .5 * separation;
  const reaction = reactionForHit(contact.zone, contact.clip, rearImpact);
  victim.attackLockUntil = now + (reaction.durationMs ?? reaction.stun);
  if (reaction === knockdown) victim.knockdownUntil = victim.attackLockUntil;
  victim.impact = {
    id: `${attackerId}:${contact.id}`,
    zone: contact.zone,
    strike: contact.clip,
    rearImpact,
    time: now,
    direction: reaction === backHeadHit
      ? victimForward
      : separation > .05 ? [dx / separation, dz / separation] : [facingX, facingZ],
  };
}

async function sync(request, response, roomId) {
  let raw = '';
  for await (const chunk of request) {
    raw += chunk;
    if (raw.length > 2048) return send(response, 413, {error:'Update too large'});
  }
  let body;
  try { body = JSON.parse(raw); } catch { return send(response, 400, {error:'Invalid update'}); }
  if (typeof body?.playerId !== 'string' || !idPattern.test(body.playerId)) {
    return send(response, 400, {error:'Invalid player ID'});
  }
  const {playerId, state, leave} = body;
  let players = rooms.get(roomId);
  if (leave === true) {
    players?.delete(playerId);
    if (players?.size === 0) rooms.delete(roomId);
    return send(response, 200, {left:true});
  }
  if (!validState(state)) return send(response, 400, {error:'Invalid player state'});
  if (!players) {
    if (rooms.size >= 100) return send(response, 503, {error:'Room server is busy'});
    rooms.set(roomId, players = new Map());
  }
  let player = players.get(playerId);
  if (!player) {
    if (players.size >= 2) return send(response, 409, {error:'This room is full'});
    const slot = [...players.values()].some(other => other.slot === 1) ? 2 : 1;
    players.set(playerId, player = {slot});
  }
  const now = Date.now();
  player.seen = now;
  if (state) {
    const {contact, car, seat, ...snapshot} = state;
    const previousSeat = player.seat;
    if (!seat) player.seat = null;
    else if (!previousSeat && now >= (player.attackLockUntil ?? 0)
      && ![...players.values()].some(other => other.seat === seat)) {
      const [x,,z,,speed] = players.car ?? [3.15,0,5.6,0,0];
      if (Math.abs(speed) < .2 && Math.hypot(state.position[0]-x,state.position[2]-z) < 3)
        player.seat = seat;
    }
    if (previousSeat === 'RF' && car && player.seat === 'RF') players.car = car;
    if (previousSeat === 'RF' && !player.seat && players.car) players.car[4] = 0;
    player.state = {...snapshot, seat:player.seat ?? null};
    const attackClip = state.overlay ?? state.base;
    if (Object.hasOwn(strikes, attackClip)) player.attack = {clip: attackClip, seen: now};
    registerContact(players, player, playerId, contact, now);
  } else {
    player.state = null;
  }
  const peers = [...players.entries()]
    .filter(([id, other]) => id !== playerId && other.state)
    .map(([id, other]) => ({id, slot:other.slot, state:other.state}));
  const impact = player.impact && (now - player.impact.time < 1400 || now < (player.attackLockUntil ?? 0))
    ? {...player.impact, age: now - player.impact.time}
    : null;
  if (players.car && ![...players.values()].some(other => other.seat === 'RF')) players.car[4] = 0;
  send(response, 200, {slot:player.slot, count:players.size, peers, impact, contactAck:player.contactAck ?? 0,
    requestedSeat:state?.seat ?? null, seat:player.seat ?? null, car:players.car ?? null});
}

createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    const room = /^\/api\/rooms\/([a-f0-9]{32})$/.exec(pathname);
    if (room && request.method === 'POST') return await sync(request, response, room[1]);
    const entry = files.get(pathname);
    if (!entry || !['GET', 'HEAD'].includes(request.method)) return send(response, 404, {error:'Not found'});
    const [file, type] = entry;
    const path = new URL(`./dist/${file}`, import.meta.url);
    const info = await stat(path);
    response.writeHead(200, {'Content-Type':type, 'Content-Length':info.size, 'Cache-Control':'no-cache'});
    if (request.method === 'HEAD') return response.end();
    const stream = createReadStream(path);
    response.once('close', () => stream.destroy());
    stream.on('error', () => response.destroy());
    stream.pipe(response);
  } catch (error) {
    if (!response.headersSent && !response.destroyed) send(response, 500, {error:'Server error'});
    else response.destroy();
    console.error(error.message);
  }
}).listen(port, process.env.HOST ?? '0.0.0.0', function () {
  const boundPort = this.address().port;
  console.log(`West Street is running at http://localhost:${boundPort}`);
  let interfaces;
  try { interfaces = networkInterfaces(); } catch { return; }
  for (const addresses of Object.values(interfaces)) {
    for (const address of addresses) {
      if (!address.internal && address.family === 'IPv4') {
        console.log(`Same network: http://${address.address}:${boundPort}`);
      }
    }
  }
});
