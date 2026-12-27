import type { PlayerState, RoomSyncResponse } from '../shared/types';

function createRandomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export interface NetworkOptions {
  readState(): PlayerState | null;
  updateRoom(response: RoomSyncResponse): void;
}

export function startRoomSync({ readState, updateRoom }: NetworkOptions): void {
  const statusEl = document.getElementById('room-status');
  const inviteBtn = document.getElementById('room-invite') as HTMLButtonElement | null;
  const secondTabLink = document.getElementById('room-second-tab') as HTMLAnchorElement | null;
  const linkInput = document.getElementById('room-link') as HTMLInputElement | null;

  let roomId = new URL(location.href).searchParams.get('room');
  const playerId = createRandomId();
  let endpoint: string | undefined;
  let inFlight = false;
  let retryAfter = 0;
  let hidden = false;

  function setStatus(text: string): void {
    if (statusEl && statusEl.textContent !== text) {
      statusEl.textContent = text;
    }
  }

  function activateRoom(): void {
    if (!roomId) return;
    const inviteUrl = new URL(location.href);
    inviteUrl.searchParams.set('room', roomId);
    history.replaceState(null, '', inviteUrl);
    endpoint = `/api/rooms/${roomId}`;
    if (linkInput) linkInput.value = inviteUrl.href;
    if (secondTabLink) {
      secondTabLink.href = inviteUrl.href;
      secondTabLink.hidden = false;
    }
    if (inviteBtn) inviteBtn.textContent = 'Copy invite';
    setStatus('Connecting to room…');
  }

  inviteBtn?.addEventListener('click', async () => {
    if (!endpoint) {
      roomId = createRandomId();
      activateRoom();
      await syncOnce();
      return;
    }
    if (linkInput) linkInput.hidden = false;
    try {
      await navigator.clipboard.writeText(linkInput?.value ?? '');
      inviteBtn.textContent = 'Invite copied';
    } catch {
      linkInput?.focus();
      linkInput?.select();
    }
  });

  async function syncOnce(): Promise<void> {
    if (!endpoint || hidden || inFlight || Date.now() < retryAfter) return;
    inFlight = true;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId, state: readState() }),
        signal: AbortSignal.timeout(2500),
      });
      if (hidden) return;
      if (response.status === 409) {
        updateRoom({ peers: [] });
        setStatus('Room full · waiting for a seat');
        retryAfter = Date.now() + 1000;
        return;
      }
      if (!response.ok) throw new Error('Room unavailable');
      const data = (await response.json()) as RoomSyncResponse;
      if (hidden) return;
      updateRoom(data);
      const waiting = data.count === 1 ? ' · waiting for friend' : '';
      setStatus(`Player ${data.slot} · ${data.count}/2${waiting}`);
    } catch {
      if (hidden) return;
      setStatus('Room disconnected · retrying…');
      updateRoom({ peers: [] });
      retryAfter = Date.now() + 1000;
    } finally {
      inFlight = false;
    }
  }

  if (/^[a-f0-9]{32}$/.test(roomId ?? '')) {
    activateRoom();
  }

  setInterval(() => {
    void syncOnce();
  }, 50);

  addEventListener('pagehide', () => {
    hidden = true;
    if (endpoint) {
      navigator.sendBeacon(endpoint, JSON.stringify({ playerId, leave: true }));
    }
  });

  addEventListener('pageshow', () => {
    hidden = false;
  });
}
