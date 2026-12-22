// Instant updates without constant asking. Each open room keeps one connection to the
// server, and the server listens to Redis once per room, however many people are in it.
// A quiet room costs almost nothing.
export class Live {
  constructor(rooms) {
    this.rooms = rooms;
    this.store = rooms.store;
    this.hubs = new Map();
  }

  // A listener has: me, state(room), presence(member, value), mail(), end().
  // Resolves once messages are arriving, so nothing is missed after it.
  async join(roomId, listener) {
    let hub = this.hubs.get(roomId);
    if (!hub) {
      hub = { listeners: new Set(), loading: false, again: false };
      this.hubs.set(roomId, hub);
      const end = () => {
        if (this.hubs.get(roomId) === hub) this.hubs.delete(roomId);
        for (const l of [...hub.listeners]) l.end();
      };
      hub.sub = this.store.subscribe(`room:${roomId}`, (text) => this.#hear(roomId, hub, text), end);
    }
    hub.listeners.add(listener);
    const leave = async () => {
      if (!hub.listeners.delete(listener) || hub.listeners.size) return;
      if (this.hubs.get(roomId) === hub) this.hubs.delete(roomId);
      (await hub.sub.catch(() => null))?.();
    };
    try { await hub.sub; } catch (e) {
      if (this.hubs.get(roomId) === hub) this.hubs.delete(roomId);
      throw e;
    }
    return leave;
  }

  #hear(roomId, hub, text) {
    let m;
    try { m = JSON.parse(text); } catch { return; }
    if (m.rev) this.#load(roomId, hub);
    if (m.who) for (const l of hub.listeners) l.presence(m.who, m.here);
    if (m.mail) for (const l of hub.listeners) if (l.me === m.mail) l.mail();
  }

  // Many changes in a row become one or two reads, shared by everyone listening here.
  async #load(roomId, hub) {
    if (hub.loading) { hub.again = true; return; }
    hub.loading = true;
    try {
      do {
        hub.again = false;
        const room = await this.rooms.load(roomId);
        for (const l of hub.listeners) l.state(room);
      } while (hub.again);
    } catch (e) { console.error('live', e.message); } finally { hub.loading = false; }
  }
}
