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
