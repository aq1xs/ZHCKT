// Excel-compatible CSV; user-controlled nicknames must never become spreadsheet formulas.
const cell=value=>{
  let text=String(value??'');
  if(/^[\s]*[=+@-]|^[\t\r\n]/.test(text))text="'"+text;
  return '"'+text.replaceAll('"','""')+'"';
};
export function predictionNames(prediction,participants=[]){
  const names=new Map(participants.map(p=>[p.id,p.nickname]));
  return prediction.playerIds.map((id,index)=>prediction.ranking?.[index]?.nickname??names.get(id)??id);
}
export function predictionsCsv(data){
  const places=data.format==='single'?['1 место','2 место','3–4: игрок 1','3–4: игрок 2','5–8: игрок 1','5–8: игрок 2','5–8: игрок 3','5–8: игрок 4']:['1 место','2 место','3 место','4 место','5–6: игрок 1','5–6: игрок 2','7–8: игрок 1','7–8: игрок 2'];
  const rows=[['Ник зрителя',...places,'Очки','Версия']];
  for(const p of data.predictions)rows.push([p.nickname,...predictionNames(p,data.participants),p.points??'',p.revision]);
  return '\uFEFF'+rows.map(row=>row.map(cell).join(';')).join('\r\n')+'\r\n';
}
