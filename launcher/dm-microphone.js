// R240: turns a microphone into 16 kHz pieces of audio, about five a second. Used by the DM
// dashboard, and by the small window that stands in for it where a page opened from a file may not
// use the microphone (Safari).
async function tableMicrophone({device, hear, ended}) {
  const stream = await navigator.mediaDevices.getUserMedia({audio: {...(device && {deviceId: {exact: device}}),
    channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true}});
  let audio, source;
  const stop = () => { stream.getTracks().forEach(track => track.stop()); audio?.close().catch(() => {}); };
  try {
    try {
      audio = new AudioContext({sampleRate: 16000});
      source = audio.createMediaStreamSource(stream);
    } catch {
      // Some browsers only open a microphone at its own rate.
      audio?.close().catch(() => {});
      audio = new AudioContext();
      source = audio.createMediaStreamSource(stream);
    }
    // Averages down to 16 kHz where the browser didn't.
    const code = `registerProcessor("table-microphone", class extends AudioWorkletProcessor {
      constructor() { super(); this.out = new Int16Array(3200); this.size = 0; this.sum = 0; this.count = 0; this.phase = 0; this.peak = 0; }
      process([input]) {
        for (const sample of input[0] || []) {
          this.sum += sample; this.count++; this.phase += 16000 / sampleRate;
          if (this.phase < 0.9999) continue;
          const value = Math.max(-1, Math.min(1, this.sum / this.count));
          this.phase -= 1; this.sum = this.count = 0;
          this.peak = Math.max(this.peak, Math.abs(value));
          this.out[this.size++] = value * 32767;
          if (this.size === this.out.length) { this.port.postMessage({samples: this.out, peak: this.peak}); this.size = this.peak = 0; }
        }
        return true;
      }
    });`;
    // A page opened from a file may load a data address here, but not a blob.
    await audio.audioWorklet.addModule("data:text/javascript," + encodeURIComponent(code));
    const node = new AudioWorkletNode(audio, "table-microphone");
    node.port.onmessage = ({data}) => hear(data.samples, data.peak);
    source.connect(node);
    // Safari only runs a node that leads somewhere. This one is silent.
    node.connect(audio.destination);
    stream.getAudioTracks()[0].onended = () => { stop(); ended?.(); };
    if (audio.state === "suspended") audio.resume().catch(() => {});
    const all = await navigator.mediaDevices.enumerateDevices();
    const devices = all.filter(d => d.kind === "audioinput" && d.label && d.deviceId && !["default", "communications"].includes(d.deviceId))
      .map(d => ({id: d.deviceId, name: d.label}));
    return {stop, devices};
  } catch (error) {
    stop();
    throw error;
  }
}
