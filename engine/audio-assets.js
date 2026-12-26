const MAX_AUDIO_BYTES = 128 * 1024 * 1024;

function supportedAudioFile(file) {
  const extension=String(file.name||"").toLowerCase().split(".").pop();
  return ["wav","mp3","ogg","opus","m4a","aac","flac","weba"].includes(extension) ||
    (typeof file.type==="string"&&file.type.startsWith("audio/"));
}

export class AudioAssetManager {
  constructor(options={}) {
    this.AudioContextClass=options.AudioContextClass ||
      globalThis.AudioContext || globalThis.webkitAudioContext || null;
    this.onState=options.onState||(()=>{});
    this.context=null;
    this.assets=new Map();
    this.playbacks=new Map();
    this.sequence=0;
    this.disposed=false;
  }

  ensureContext() {
    if(this.disposed) throw new Error("Audio manager is disposed.");
    if(!this.AudioContextClass) throw new Error("このブラウザーはWeb Audio APIに対応していません。");
    if(!this.context) this.context=new this.AudioContextClass({latencyHint:"interactive"});
    return this.context;
  }

  async importFile(file) {
    if(!file||typeof file.arrayBuffer!=="function") throw new TypeError("Audio file is required.");
    if(!supportedAudioFile(file)) throw new Error("対応していない音声形式です。WAV、MP3、Ogg、AAC、M4A、FLACを選択してください。");
    if(file.size>MAX_AUDIO_BYTES) throw new RangeError("音声ファイルは128 MB以下にしてください。");
    const context=this.ensureContext();
    if(context.state==="suspended") await context.resume();
    const bytes=await file.arrayBuffer();
    let buffer;
    try { buffer=await context.decodeAudioData(bytes.slice(0)); }
    catch(error) { throw new Error("音声をデコードできませんでした。形式またはファイルの破損を確認してください。",{cause:error}); }
    if(this.disposed) throw new Error("Audio manager was disposed during import.");
    const decodedBytes=buffer.length*buffer.numberOfChannels*4;
    if(!Number.isFinite(decodedBytes)||decodedBytes>256*1024*1024) {
      throw new RangeError("デコード後の音声データが256 MBを超えるため読み込めません。");
    }
    const id="audio-"+(++this.sequence).toString(36)+"-"+Date.now().toString(36);
    const asset={
      id,name:String(file.name).slice(0,128),type:file.type||"audio/unknown",
      size:file.size,duration:buffer.duration,channels:buffer.numberOfChannels,
      sampleRate:buffer.sampleRate,buffer
    };
    this.assets.set(id,asset);
    this.onState({type:"imported",asset:this.describe(asset)});
    return this.describe(asset);
  }

  describe(asset) {
    return {
      id:asset.id,name:asset.name,type:asset.type,size:asset.size,
      duration:asset.duration,channels:asset.channels,sampleRate:asset.sampleRate
    };
  }

  list() { return [...this.assets.values()].map(asset=>this.describe(asset)); }

  play(id,options={}) {
    const asset=this.assets.get(id);
    if(!asset) throw new Error("指定された音声アセットが見つかりません。");
    this.stop(id);
    const context=this.ensureContext();
    const source=context.createBufferSource();
    const gain=context.createGain();
    source.buffer=asset.buffer;
    source.loop=Boolean(options.loop);
    gain.gain.value=Number.isFinite(options.volume)?Math.max(0,Math.min(1,options.volume)):1;
    let panner=null;
    if(options.spatial!==false&&typeof context.createPanner==="function") {
      panner=context.createPanner();
      panner.panningModel="HRTF";
      panner.distanceModel="inverse";
      panner.refDistance=1;
      panner.maxDistance=100;
      panner.rolloffFactor=1;
      source.connect(panner);
      panner.connect(gain);
    } else source.connect(gain);
    gain.connect(context.destination);
    const offset=Number.isFinite(options.offset)?Math.max(0,Math.min(asset.duration,options.offset)):0;
    const playback={id,source,gain,panner,startedAt:context.currentTime,offset,paused:false,loop:source.loop};
    this.playbacks.set(id,playback);
    source.onended=()=>{
      if(this.playbacks.get(id)===playback) {
        this.playbacks.delete(id);
        this.onState({type:"ended",id});
      }
    };
    source.start(0,offset);
    if(options.position) this.setPosition(id,options.position);
    this.onState({type:"playing",id});
    return id;
  }

  pause(id) {
    const playback=this.playbacks.get(id);
    if(!playback||playback.paused) return false;
    const context=this.context;
    const asset=this.assets.get(id);
    if(asset) {
      const elapsed=Math.max(0,context.currentTime-playback.startedAt);
      playback.offset=playback.loop
        ? (playback.offset+elapsed)%asset.duration
        : Math.min(asset.duration,playback.offset+elapsed);
    }
    playback.paused=true;
    playback.source.onended=null;
    try { playback.source.stop(); } catch {}
    playback.source.disconnect();
    playback.panner?.disconnect();
    playback.gain.disconnect();
    this.playbacks.delete(id);
    this.onState({type:"paused",id,offset:playback.offset});
    return playback.offset;
  }

  stop(id) {
    const playback=this.playbacks.get(id);
    if(!playback) return false;
    playback.source.onended=null;
    try { playback.source.stop(); } catch {}
    playback.source.disconnect();
    playback.panner?.disconnect();
    playback.gain.disconnect();
    this.playbacks.delete(id);
    this.onState({type:"stopped",id});
    return true;
  }

  setPosition(id,position) {
    const playback=this.playbacks.get(id);
    if(!playback||!playback.panner||!position||position.length<3||
      ![position[0],position[1],position[2]].every(Number.isFinite)) return false;
    const p=playback.panner;
    if(p.positionX) {
      p.positionX.value=position[0];p.positionY.value=position[1];p.positionZ.value=position[2];
    } else p.setPosition(position[0],position[1],position[2]);
    return true;
  }

  pauseAll() { for(const id of [...this.playbacks.keys()]) this.pause(id); }
  stopAll() { for(const id of [...this.playbacks.keys()]) this.stop(id); }
  suspend() {
    if (!this.context || this.context.state === "closed" || this.context.state === "suspended") return Promise.resolve(false);
    return this.context.suspend().then(() => true);
  }
  resume() {
    if (!this.context || this.context.state === "closed" || this.context.state === "running") return Promise.resolve(false);
    return this.context.resume().then(() => true);
  }

  remove(id) {
    this.stop(id);
    return this.assets.delete(id);
  }

  dispose() {
    if(this.disposed) return;
    this.disposed=true;
    this.stopAll();
    this.assets.clear();
    const context=this.context;
    this.context=null;
    if(context&&context.state!=="closed") void context.close();
  }
}
