import test from "node:test";
import assert from "node:assert/strict";
import { AudioAssetManager } from "../engine/audio-assets.js";

class FakeAudioContext {
  static last;
  constructor(){this.state="running";this.currentTime=0;this.destination={};this.sources=[];FakeAudioContext.last=this;}
  async decodeAudioData(){return {duration:4,numberOfChannels:2,sampleRate:48000,length:192000};}
  createBufferSource(){
    const source={buffer:null,loop:false,onended:null,connected:false,connect(){this.connected=true;},disconnect(){this.connected=false;},start(_when,offset){this.offset=offset;this.started=true;},stop(){this.started=false;}};
    this.sources.push(source);return source;
  }
  createGain(){return {gain:{value:1},connect(){},disconnect(){}};}
  createPanner(){return {positionX:{value:0},positionY:{value:0},positionZ:{value:0},connect(){},disconnect(){}};}
  async suspend(){this.state="suspended";}
  async resume(){this.state="running";}
  async close(){this.state="closed";}
}

test("audio manager imports, spatially plays, pauses and resumes context safely", async () => {
  const states=[];
  const manager=new AudioAssetManager({AudioContextClass:FakeAudioContext,onState:state=>states.push(state)});
  const file=new File([new Uint8Array([1,2,3,4])],"music.wav",{type:"audio/wav"});
  const asset=await manager.importFile(file);
  assert.equal(asset.duration,4);
  assert.equal(asset.channels,2);
  assert.equal(manager.list().length,1);
  assert.equal(manager.play(asset.id,{volume:0.5,loop:true,position:[1,2,3]}),asset.id);
  assert.equal(FakeAudioContext.last.sources.length,1);
  assert.equal(manager.setPosition(asset.id,[4,5,6]),true);
  const panner=manager.playbacks.get(asset.id).panner;
  assert.equal(panner.positionX.value,4);
  assert.equal(await manager.suspend(),true);
  assert.equal(FakeAudioContext.last.state,"suspended");
  assert.equal(await manager.resume(),true);
  assert.equal(FakeAudioContext.last.state,"running");
  assert.equal(manager.stop(asset.id),true);
  assert.ok(states.some(state=>state.type==="playing"));
  assert.ok(states.some(state=>state.type==="stopped"));
  manager.dispose();
  assert.equal(FakeAudioContext.last.state,"closed");
});

test("audio manager validates formats and refuses use after disposal", async () => {
  const manager=new AudioAssetManager({AudioContextClass:FakeAudioContext});
  await assert.rejects(()=>manager.importFile({
    name:"document.txt",type:"text/plain",size:1,arrayBuffer:async()=>new ArrayBuffer(1)
  }),/音声形式/);
  manager.dispose();
  await assert.rejects(()=>manager.importFile({
    name:"sound.wav",type:"audio/wav",size:1,arrayBuffer:async()=>new ArrayBuffer(1)
  }),/disposed/);
});

class FakeNativeAudio {
  static last;
  constructor() { this.currentTime=0;this.duration=12;this.volume=1;this.loop=false;this.listeners=new Map();this.paused=false;FakeNativeAudio.last=this; }
  canPlayType(type) { return type==="audio/flac" ? "probably" : ""; }
  addEventListener(name,callback) { this.listeners.set(name,callback); }
  removeEventListener(name) { this.listeners.delete(name); }
  play() { this.paused=false;return Promise.resolve(); }
  pause() { this.paused=true; }
  removeAttribute() { this.src=""; }
  load() {}
}
test("codec fallback uses native HTMLAudio when Web Audio decode cannot handle a supported format", async () => {
  const revoked=[];
  const urlApi={createObjectURL:()=> "blob:test-audio",revokeObjectURL:url=>revoked.push(url)};
  const manager=new AudioAssetManager({AudioContextClass:null,AudioClass:FakeNativeAudio,urlApi});
  const file={name:"ambience.flac",type:"audio/flac",size:4,arrayBuffer:async()=>new ArrayBuffer(4)};
  const asset=await manager.importFile(file,{id:"asset-restored"});
  assert.equal(asset.id,"asset-restored");
  assert.equal(asset.playbackBackend,"html-audio");
  assert.equal(asset.spatialAudio,false);
  assert.equal(manager.play(asset.id,{loop:true,volume:0.4,offset:3}),asset.id);
  assert.equal(FakeNativeAudio.last.loop,true);
  assert.equal(FakeNativeAudio.last.volume,0.4);
  assert.equal(FakeNativeAudio.last.paused,false);
  FakeNativeAudio.last.currentTime=5.5;
  assert.equal(manager.pause(asset.id),5.5);
  assert.deepEqual(revoked,["blob:test-audio"]);
  assert.equal(manager.play(asset.id,{offset:5.5}),asset.id);
  assert.equal(manager.stop(asset.id),true);
  assert.deepEqual(revoked,["blob:test-audio","blob:test-audio"]);
  assert.equal(manager.remove(asset.id),true);
  manager.dispose();
});

test("native codec fallback rejects unsupported browser codecs with a clear error", async () => {
  class UnsupportedAudio extends FakeNativeAudio {
    canPlayType() { return ""; }
  }
  const manager=new AudioAssetManager({AudioContextClass:null,AudioClass:UnsupportedAudio,urlApi:{createObjectURL:()=> "blob:x",revokeObjectURL:()=>{}}});
  await assert.rejects(()=>manager.importFile({
    name:"movie.flac",type:"audio/flac",size:1,arrayBuffer:async()=>new ArrayBuffer(1)
  }),/このブラウザーは audio\/flac を再生できません/);
  manager.dispose();
});

test("native playback resume restores the paused time offset",async()=>{
  const urlApi={createObjectURL:()=> "blob:resume",revokeObjectURL:()=>{}};
  const manager=new AudioAssetManager({AudioContextClass:null,AudioClass:FakeNativeAudio,urlApi});
  const file={name:"resume.flac",type:"audio/flac",size:4,arrayBuffer:async()=>new ArrayBuffer(4)};
  const asset=await manager.importFile(file,{id:"resume"});
  manager.play(asset.id);
  FakeNativeAudio.last.currentTime=7.25;
  assert.equal(manager.pause(asset.id),7.25);
  manager.resumeAsset(asset.id);
  const playback=manager.playbacks.get(asset.id);
  assert.equal(playback.offset,7.25);
  const seek=FakeNativeAudio.last.listeners.get("loadedmetadata");
  seek?.();
  assert.equal(FakeNativeAudio.last.currentTime,7.25);
  manager.stop(asset.id);
  assert.equal(manager.assets.get(asset.id).resumeOffset,0);
  manager.dispose();
});
