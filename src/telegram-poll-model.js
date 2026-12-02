import {Api} from 'teleproto';
import {spoilerPreview} from './rich-text.js';

const keyOf = bytes => btoa(Array.from(bytes,value=>String.fromCharCode(value)).join('')).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const plain = rich => spoilerPreview(rich?.text || '',rich?.entities || []);

export function describePoll(message,version=JSON.stringify) {
  if(!(message.media instanceof Api.MessageMediaPoll))return null;
  const {poll,results}=message.media;
  if(!poll || !results)return null;
  const closed=!!(poll.closed || poll.closeDate && poll.closeDate<=Date.now()/1000);
  const counts=new Map((results.results || []).map(r=>[keyOf(r.option),r]));
  const voted=!results.min && [...counts.values()].some(r=>r.chosen);
  const visible=(voted || closed) && (!poll.hideResultsUntilClose || closed);
  const total=Number.isSafeInteger(results.totalVoters)?results.totalVoters:null;
  const choices=poll.answers.filter(a=>a.option?.length).map(answer=>{
    const key=keyOf(answer.option), result=counts.get(key);
    const votes=result?.voters ?? (result?null:0);
    return {key,text:plain(answer.text),chosen:!!(!results.min && result?.chosen),
      correct:!!(visible && result?.correct),percent:visible && votes!==null && total!==null ?
        (total?Math.min(100,Math.round(votes*100/total)):0):null};
  });
  const unreadVotes=results.hasUnreadVotes && version([String(poll.id),total,closed,choices]);
  return {id:String(poll.id),...(unreadVotes && {unreadVotes}),question:plain(poll.question),choices,total,closed,voted,public:!!poll.publicVoters,
    multiple:!!poll.multipleChoice,quiz:!!poll.quiz,locked:!!(poll.revotingDisabled || poll.quiz),
    restricted:!!(poll.subscribersOnly || poll.countriesIso2?.length),partial:!!results.min,
    solution:visible?spoilerPreview(results.solution || '',results.solutionEntities || []):''};
}
