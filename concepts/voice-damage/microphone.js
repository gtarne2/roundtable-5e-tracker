// Runs beside the page's audio: gathers microphone samples and hands them over about every 0.2 seconds.
class Microphone extends AudioWorkletProcessor {
  constructor() { super(); this.held = []; this.size = 0; }
  process([input]) {
    const samples = input[0];
    if (samples) {
      this.held.push(samples.slice());
      this.size += samples.length;
      if (this.size >= sampleRate / 5) { this.port.postMessage(this.held); this.held = []; this.size = 0; }
    }
    return true;
  }
}
registerProcessor('microphone', Microphone);
