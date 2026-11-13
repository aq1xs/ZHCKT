// Offline audit of every champion's exported spell graph. This generates
// candidates, not assumptions about which runtime buffs Companion will send.
const fs=require('node:fs/promises'),path=require('node:path');
async function main(){
  const catalog=JSON.parse(await fs.readFile(path.join(__dirname,'../../../desktop/public/assets/catalog.json'),'utf8'));
  const patch=catalog.patch.split('.').slice(0,2).join('.');
  const cache=path.join('.inspection',`spell-audit-${patch}`);await fs.mkdir(cache,{recursive:true});
  const out={patch:catalog.patch,source:'https://raw.communitydragon.org/'+patch+'/game/',notes:['All champion exports are inspected. Spell children include projectiles and internal helpers, not only player recasts.','Static candidates do not establish runtime buff delivery or ownership. Only live packet tests validate those.'],champions:{}};
  const jobs=Object.keys(catalog.champions);let failures=0;
  async function worker(){while(jobs.length){const id=jobs.shift(),name=id.toLowerCase();try{
    const file=path.join(cache,id+'.json');let bin;
    try{bin=JSON.parse(await fs.readFile(file,'utf8'));}catch{const r=await fetch(`${out.source}data/characters/${name}/${name}.bin.json`,{signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(`HTTP ${r.status}`);bin=await r.json();await fs.writeFile(file,JSON.stringify(bin));}
    const entries=Object.entries(bin),root=entries.find(([k,v])=>v.__type==='CharacterRecord'&&/\/Root$/i.test(k))?.[1];
    const records=entries.filter(([k,v])=>v.__type==='SpellObject');
    const families=(root?.spells||[]).slice(0,4).map((ref,i)=>{
      const base=bin[ref],family=ref.slice(0,ref.lastIndexOf('/'));
      const owner=bin[family];
      const refs=[...new Set([ref,...(owner?.mChildSpells||[]),...records.filter(([k])=>!family.endsWith('/Spells')&&k.startsWith(family+'/')).map(([k])=>k)])];
      const variants=refs.map(k=>({path:k,id:bin[k]?.mScriptName||bin[k]?.ObjectName,icons:bin[k]?.mSpell?.mImgIconName||[],tags:bin[k]?.mSpell?.mSpellTags||[],buff:!!bin[k]?.mBuff,relatedBuffs:(bin[k]?.mSpell?.mSpellPassives||[]).map(p=>p.mBuff).filter(Boolean)}));
      const images=new Set(variants.flatMap(v=>v.icons.map(x=>x.toLowerCase())));
      return {slot:'QWER'[i],base:base?.mScriptName||base?.ObjectName,rootPath:ref,recastOrReplace:variants.some(v=>v.tags.some(t=>/RecastOrReplace|Transformation/i.test(t))),distinctIconCount:images.size,variants};
    });
    const buffs=records.filter(([k,v])=>v.mBuff).map(([k,v])=>({id:v.mScriptName||v.ObjectName,path:k,icons:v.mSpell?.mImgIconName||[],description:v.mBuff.mDescription,tooltip:v.mBuff.mTooltipData?.mLocKeys}));
    const linked=new Set(families.flatMap(f=>f.variants.map(v=>v.path)));
    const otherSpells=records.filter(([k])=>!linked.has(k)).map(([k,v])=>({path:k,id:v.mScriptName||v.ObjectName,icons:v.mSpell?.mImgIconName||[],tags:v.mSpell?.mSpellTags||[],buff:!!v.mBuff}));
    out.champions[id]={name:catalog.champions[id].name,families,otherSpells,buffs,spellObjectCount:records.length,status:'static-data-reviewed; runtime behavior not assumed'};
  }catch(e){failures++;out.champions[id]={error:e.message};console.error(id,e.message);}}}
  await Promise.all(Array.from({length:8},worker));
  const rules=JSON.parse(await fs.readFile('artifacts/form-buff-research/form-rules-16.21.json','utf8'));
  let sameIdMultipleIcons=0;
  for(const [id,c] of Object.entries(out.champions)) {
    if(c.error)continue;
    c.fallbackRules=(rules.champions[id]?.forms||[]).map(f=>({name:f.name,buffs:f.buffs,spells:f.spells}));
    c.runtimeValidated=rules.champions[id]?.liveValidated===true;
    c.reviewStatus='Static data reviewed; runtime delivery and behavior not assumed';
    if(c.families.some(f=>f.variants.some(s=>new Set(s.icons.filter(x=>typeof x==='string'&&/^assets\//i.test(x)&&/\.(dds|png)$/i.test(x)).map(x=>x.toLowerCase())).size>1)))sameIdMultipleIcons++;
  }
  out.summary={total:Object.keys(catalog.champions).length,reviewed:Object.values(out.champions).filter(c=>!c.error).length,failures,tagged:Object.entries(out.champions).filter(([k,c])=>c.families?.some(f=>f.recastOrReplace)).map(([k])=>k),multipleIcons:Object.entries(out.champions).filter(([k,c])=>c.families?.some(f=>f.distinctIconCount>1)).map(([k])=>k)};
  out.summary.sameIdMultipleIcons=sameIdMultipleIcons;
  out.summary.buffRuleChampions=Object.values(rules.champions).filter(c=>c.forms?.length).length;
  await fs.mkdir('artifacts/spell-audit',{recursive:true});await fs.writeFile(`artifacts/spell-audit/${patch}.json`,JSON.stringify(out,null,2));
  console.log(JSON.stringify(out.summary,null,2));if(failures)process.exitCode=1;
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
