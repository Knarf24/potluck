// Live calls. Sound and video go straight from browser to browser (WebRTC).
// The server only passes along the short messages that set the call up.
import { openMic } from './mic.js';

const ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] };

export class Call {
  constructor({ me, send, onchange, onring }) {
    Object.assign(this, { me, send, onchange, onring });
    this.peers = new Map();
    this.on = false;
  }

  async join() {
    if (this.on || this.joining) return;
    this.joining = true;
    try { this.mic = await openMic(); } finally { this.joining = false; }
    this.stream = new MediaStream([this.mic.track]);
    this.sid = crypto.randomUUID();
    this.on = true;
    this.muted = false;
    this.silent = false;
    this.onchange();
    await this.send('*', { type: 'hello', sid: this.sid });
  }

  leave() {
    if (!this.on) return;
    this.on = false;
    this.send('*', { type: 'bye' });
    for (const id of [...this.peers.keys()]) this.#drop(id);
    this.camera?.stop();
    this.mic.close();
    this.mic = null;
    this.silent = false;
    this.stream = null;
    this.onchange();
  }

  #mute(on) {
    this.muted = on;
    this.mic.track.enabled = this.mic.raw.enabled = !on;
  }

  toggleMute() {
    this.#mute(!this.muted);
    this.onchange();
  }

  // Two devices in one room hear each other, which makes an echo that no filter can
  // remove. Turning off both the sound and the microphone on one of them stops it.
  setSilent(on) {
    this.silent = on;
    this.#mute(on);
    this.onchange();
  }

  setFilter(on) {
    this.mic?.setFilter(on);
    this.onchange();
  }

  get camera() { return this.stream?.getVideoTracks()[0] || null; }

  async toggleCamera() {
    const old = this.camera;
    if (old) {
      this.stream.removeTrack(old);
      old.stop();
      for (const p of this.peers.values()) for (const s of p.pc.getSenders()) if (s.track === old) p.pc.removeTrack(s);
    } else {
      const cam = await navigator.mediaDevices.getUserMedia({ video: { width: 480, height: 480 } });
      if (!this.on) { cam.getTracks().forEach((t) => t.stop()); return; }
      const track = cam.getVideoTracks()[0];
      this.stream.addTrack(track);
      for (const p of this.peers.values()) p.pc.addTrack(track, this.stream);
    }
    this.onchange();
  }

  #drop(id) {
    this.peers.get(id)?.pc.close();
    this.peers.delete(id);
    this.onchange();
  }

  #peer(id, sid) {
    let p = this.peers.get(id);
    if (p && p.sid === sid) return p;
    if (p) p.pc.close();
    const pc = new RTCPeerConnection(ICE);
    p = { pc, sid, stream: new MediaStream(), polite: this.me < id, offering: false, queue: Promise.resolve() };
    this.peers.set(id, p);
    for (const t of this.stream.getTracks()) pc.addTrack(t, this.stream);
    pc.ontrack = ({ track }) => {
      for (const t of p.stream.getTracks()) if (t.kind === track.kind && t !== track) p.stream.removeTrack(t);
      p.stream.addTrack(track);
      this.onchange();
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') { p.failed = true; if (!p.polite) pc.restartIce(); }
      if (pc.connectionState === 'connected') p.failed = false;
      this.onchange();
    };
    pc.onnegotiationneeded = async () => {
      try {
        p.offering = true;
        await pc.setLocalDescription();
        await this.#describe(id, p);
      } catch (e) { console.warn('call setup', e); } finally { p.offering = false; }
    };
    this.onchange();
    return p;
  }

  // Wait briefly for network addresses so each step needs only one message.
  async #describe(id, p) {
    const { pc } = p;
    if (pc.iceGatheringState !== 'complete') {
      await new Promise((ok) => {
        setTimeout(ok, 1500);
        pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && ok());
      });
    }
    if (pc.signalingState !== 'closed') await this.send(id, { type: 'sdp', sid: this.sid, cam: Boolean(this.camera), sdp: pc.localDescription });
  }

  async receive(from, data) {
    if (!this.on) {
      if (data.type === 'hello') this.onring(from);
      if (data.type === 'bye') this.onring(from, true);
      return;
    }
    if (data.type === 'bye') return this.#drop(from);
    if (data.type === 'hello') return void this.#peer(from, data.sid);
    if (data.type !== 'sdp') return;
    const p = this.#peer(from, data.sid);
    p.camera = data.cam;
    this.onchange();
    p.queue = p.queue.then(async () => {
      const { pc } = p;
      const isOffer = data.sdp.type === 'offer';
      const clash = isOffer && (p.offering || pc.signalingState !== 'stable');
      if (clash && !p.polite) return;
      if (!isOffer && pc.signalingState !== 'have-local-offer') return;
      await pc.setRemoteDescription(data.sdp);
      if (isOffer) { await pc.setLocalDescription(); await this.#describe(from, p); }
    }).catch((e) => console.warn('call setup', e));
  }
}
