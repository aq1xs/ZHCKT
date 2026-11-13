import { randomUUID } from 'node:crypto';
export function fixture() {
  const players=Array.from({length:8},(_,i)=>({id:randomUUID(),nickname:'Fixture '+(i+1)}));
  return {schemaVersion:1,players,tournaments:[{id:randomUUID(),name:'Isolated verification',format:'double',bestOf:1,
    roundFormats:{},finalBestOf:1,resetFinalBestOf:1,grandFinalReset:true,eventDate:null,map:'howling_abyss',drawMode:'quick',
    revision:0,startedAt:null,participants:players.map((p,i)=>({...p,slot:i+1})),games:[]}]};
}
