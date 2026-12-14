import { localRaceAsset } from "./local-race-assets";

type SoundName = "click" | "countdown" | "countGo" | "booster" | "boostStart" | "boostDrift" | "finalLap" | "collide" | "crash" | "finish" | "wrongWay" | "reset";

const AUDIO_BASE = "/assets/audio";

export class AudioManager {
  private master = 1;
  private muted = false;
  private unlocked = false;
  private unlockPromise: Promise<void> | null = null;
  private menuMusic = this.createLoop(`${AUDIO_BASE}/menu.ogg`, 0);
  private raceMusic = this.createLoop("", 0);
  private engine = this.createLoop(`${AUDIO_BASE}/engine.ogg`, 0);
  private engineBank = "common";
  private drift = this.createLoop(`${AUDIO_BASE}/drift.ogg`, 0);
  private unlockProbe = new Audio(`${AUDIO_BASE}/click.ogg`);
  private sounds = new Map<SoundName, string>([
    ["click", `${AUDIO_BASE}/click.ogg`],
    ["countdown", `${AUDIO_BASE}/countdown.flac`],
    ["countGo", `${AUDIO_BASE}/count-go.flac`],
    ["booster", `${AUDIO_BASE}/booster.ogg`],
    ["boostStart", `${AUDIO_BASE}/booster.ogg`],
    ["finalLap", `${AUDIO_BASE}/final-lap.flac`],
    ["finish", `${AUDIO_BASE}/race-finish.flac`],
    ["boostDrift", `${AUDIO_BASE}/boosterDrift.ogg`],
    ["collide", `${AUDIO_BASE}/collide.ogg`],
    ["crash", `${AUDIO_BASE}/crash.ogg`],
    ["wrongWay", `${AUDIO_BASE}/wrongway.flac`],
    ["reset", `${AUDIO_BASE}/reset.flac`],
  ]);
  private target = {
    menu: 0,
    race: 0,
    engine: 0,
    drift: 0,
  };
  private voices = new Map<string, HTMLAudioElement[]>();
  private loopsStarting = new WeakSet<HTMLAudioElement>();
  private raceCuesPrepared = false;

  constructor() {
    this.engine.preservesPitch = false;
    this.engine.volume = 0;
    this.drift.preservesPitch = false;
    this.drift.volume = 0;
    this.menuMusic.volume = 0;
    this.raceMusic.volume = 0;
    this.unlockProbe.volume = 0;
  }

  async unlock() {
    if (this.unlocked) {
      return;
    }
    if (this.unlockPromise) return this.unlockPromise;
    this.unlockPromise = this.unlockProbe.play().then(
      () => {
        this.unlocked = true;
      },
      () => {
        this.unlocked = false;
      },
    ).finally(() => {
      this.unlockPromise = null;
    });
    return this.unlockPromise;
  }

  isUnlocked() {
    return this.unlocked;
  }

  resumeRaceAudio() {
    void this.unlock();
    if (this.target.race > 0 && this.raceMusic.paused) void this.safePlay(this.raceMusic);
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    for (const audio of [this.menuMusic, this.raceMusic, this.engine, this.drift]) {
      audio.muted = muted;
    }
    for (const pool of this.voices.values()) {
      for (const audio of pool) audio.muted = muted;
    }
    return this.muted;
  }

  setKartEngine(engineSound: unknown) {
    const bank = engineSound === "cotton6" ? "cotton6" : "common";
    if (bank === this.engineBank) return;
    this.engineBank = bank;
    this.engine.pause();
    const base = bank === "common" ? AUDIO_BASE : `${AUDIO_BASE}/cotton6`;
    this.engine.src = bank === "common" ? `${base}/engine.ogg` : `${base}/motor.ogg`;
    this.sounds.set("booster", `${base}/booster.ogg`);
  }

  toggleMute() {
    return this.setMuted(!this.muted);
  }

  isMuted() {
    return this.muted;
  }

  playMenu() {
    this.target.menu = 0.34;
    this.target.race = 0;
    this.target.engine = 0;
    this.target.drift = 0;
    if (this.menuMusic.paused) void this.safePlay(this.menuMusic);
  }

  playRace(musicUrl: string) {
    this.target.menu = 0;
    this.target.race = 0.26;
    if (!this.raceCuesPrepared) {
      this.raceCuesPrepared = true;
      void localRaceAsset("finish.ogg").then(url => { if (url) this.sounds.set("finish", url); });
      const cue = this.sounds.get("countdown")!;
      void fetch(cue).then(async response => {
        if (response.ok) this.sounds.set("countdown", URL.createObjectURL(await response.blob()));
      }).catch(() => undefined);
    }
    this.menuMusic.pause();
    this.menuMusic.currentTime = 0;
    if (this.raceMusic.dataset.source !== musicUrl) {
      this.raceMusic.pause();
      this.raceMusic.src = `/assets/${musicUrl}`;
      this.raceMusic.dataset.source = musicUrl;
      this.raceMusic.currentTime = 0;
    }
    void this.safePlay(this.raceMusic);
  }

  stopRace() {
    this.target.race = 0;
    this.target.engine = 0;
    this.target.drift = 0;
    this.raceMusic.pause();
    this.engine.pause();
    this.drift.pause();
    for (const pool of this.voices.values()) {
      for (const audio of pool) audio.pause();
    }
  }

  update(delta: number, speed: number, throttle: boolean, drifting: boolean, boosting: boolean) {
    const safeDelta = Math.min(delta, 0.1);
    this.target.engine =
      speed > 1 || throttle ? Math.min(0.2, 0.07 + Math.abs(speed) * 0.0015) : 0;
    this.target.drift = drifting && speed > 14 ? 0.16 : 0;

    this.engine.playbackRate = Math.max(0.52, Math.min(1.75, 0.62 + Math.abs(speed) * 0.0042));
    this.drift.playbackRate = Math.max(0.82, Math.min(1.35, 0.86 + Math.abs(speed) * 0.0018));

    this.menuMusic.volume = this.lerpVolume(this.menuMusic.volume, this.target.menu, safeDelta, 2.2);
    this.raceMusic.volume = this.lerpVolume(this.raceMusic.volume, this.target.race, safeDelta, 1.7);
    this.engine.volume = this.lerpVolume(
      this.engine.volume,
      this.target.engine * (boosting ? 1.28 : 1),
      safeDelta,
      5,
    );
    this.drift.volume = this.lerpVolume(this.drift.volume, this.target.drift, safeDelta, 7);

    this.updateLoop(this.engine, this.target.engine);
    this.updateLoop(this.drift, this.target.drift);
  }

  private updateLoop(audio: HTMLAudioElement, targetVolume: number) {
    if (targetVolume > 0 && this.unlocked && audio.paused && !this.loopsStarting.has(audio)) {
      this.loopsStarting.add(audio);
      void this.safePlay(audio).finally(() => this.loopsStarting.delete(audio));
    } else if (targetVolume === 0 && audio.volume < 0.004 && !audio.paused) {
      audio.pause();
    }
  }

  sfx(name: SoundName) {
    if (!this.unlocked) {
      void this.unlock().then(() => this.playSfx(name));
      return;
    }
    this.playSfx(name);
  }

  private playSfx(name: SoundName) {
    const source = this.sounds.get(name);
    if (!source || !this.unlocked) {
      return;
    }
    const voices = this.voices.get(source) ?? [];
    let audio = voices.find(voice => voice.ended || voice.paused);
    if (!audio) {
      audio = new Audio(source);
      voices.push(audio);
      this.voices.set(source, voices);
    }
    if (audio.currentTime !== 0) audio.currentTime = 0;
    audio.muted = this.muted;
    audio.volume = 0.58;
    void this.safePlay(audio);
  }

  private createLoop(source: string, volume: number) {
    const audio = new Audio();
    audio.preload = "none";
    if (source) audio.src = source;
    audio.loop = true;
    audio.volume = volume;
    return audio;
  }

  private lerpVolume(current: number, target: number, delta: number, speed: number) {
    const wanted = this.muted ? 0 : target * this.master;
    return current + (wanted - current) * Math.min(1, delta * speed);
  }

  private async safePlay(audio: HTMLAudioElement) {
    try {
      await audio.play();
    } catch {
      // Browsers may still refuse playback until the next direct gesture.
    }
  }
}
