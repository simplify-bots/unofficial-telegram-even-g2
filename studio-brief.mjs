// Written for the Studio North demo. This module accepts no chat history, account or message arguments.
import {askAssistant} from './openrouter.mjs';

const sources=[
  {id:1,text:'Are we keeping the warm finish for the lobby?'},
  {id:2,text:'Our original drawing handoff was planned for noon.'},
  {id:3,text:'The client approved the warm finish this morning.',voice:true},
  {id:4,text:'The revised drawing is due by 3 p.m.'},
  {id:5,text:'Who can collect the signed sample from reception?'},
];
const copy={
  en:{title:'Studio North · AI demo',decision:'Decision',deadline:'Deadline',question:'Open question',source:'Demo source',voice:'Voice transcript',text:'Message'},
  ru:{title:'Studio North · AI-демо',decision:'Решение',deadline:'Срок',question:'Открытый вопрос',source:'Источник из примера',voice:'Текст голосового',text:'Сообщение'},
  fr:{title:'Studio North · Démo IA',decision:'Décision',deadline:'Échéance',question:'Question ouverte',source:'Source de la démo',voice:'Transcription',text:'Message'},
};
const instruction='Read this authored example in chronological order. Identify the final confirmed decision, the latest drawing deadline (skip superseded plans), and a question still unanswered in the example. Return only JSON with keys decision, deadline and question. Each value must be the integer ID of its supporting message; use null if no message supports a key. Do not generate text.';
const example=sources.map(row=>row.id+'. '+(row.voice?'[Voice transcript] ':'')+row.text).join('\n');

export async function studioBrief(language,signal,ask=askAssistant){
  const words=copy[language] || copy.en;
  const response=await ask(example,[],{signal,instruction});
  const json=response.trim().replace(/^```(?:json)?\s*|\s*```$/gi,'');
  const selection=JSON.parse(json);
  if(!selection || typeof selection!=='object' || Array.isArray(selection))throw Error('Invalid example selection.');
  const facts=[],seen=new Set();
  for(const kind of ['decision','deadline','question']){
    const id=selection[kind];
    if(id===null)continue;
    const source=sources.find(item=>item.id===id);
    if(!source || seen.has(id))throw Error('Invalid example source.');
    seen.add(id);
    facts.push(words[kind]+' · '+source.text+' /source_'+id);
  }
  if(!facts.length)throw Error('No supported example sources.');
  return [words.title,...facts].join('\n\n');
}

export function studioSource(command,language){
  const match=/^\/source_([1-5])$/.exec(command);
  if(!match)return null;
  const row=sources[Number(match[1])-1],words=copy[language] || copy.en;
  return words.source+' '+row.id+' · '+(row.voice?words.voice:words.text)+'\n'+row.text;
}
