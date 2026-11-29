import {commandText,commandPrefix,matchingCommands} from './bot-commands.js';
import {phraseLimit,phraseLength} from './personal-phrases.js';
import {t, language} from './i18n.js';
const graphemes = new Intl.Segmenter(undefined,{granularity:'grapheme'});

export function draftViewport(text,cursor,maxWidth,measure,maxLines=2){
  const lines=[];
  let start=0,end=0,width=0;
  function wrap(nextStart){
    lines.push({start,end});
    start=nextStart;end=nextStart;width=0;
  }
  function append(part,at,w=measure(part)){
    if(width && width+w>maxWidth)wrap(at);
    width+=w;end=at+part.length;
  }
  for(const match of text.matchAll(/\r\n|[\r\n]|[^\S\r\n]+|\S+/gu)){
    const part=match[0],at=match.index;
    if(part[0]==='\r' || part[0]==='\n'){wrap(at+part.length);continue;}
    const w=measure(part);
    if(w<=maxWidth){append(part,at,w);continue;}
    if(width)wrap(at);
    for(const {segment,index} of graphemes.segment(part))append(segment,at+index);
  }
  lines.push({start,end});
  const active=Math.max(0,lines.findLastIndex(line=>line.start<=cursor));
  const first=Math.max(0,Math.min(active-Math.floor(maxLines/2),lines.length-maxLines));
  return lines.slice(first,first+maxLines).map((line,i)=>({...line,caret:first+i===active}));
}
const groups = {
  ru:['абвг','деёж','зийк','лмно','прст','уфхц','чшщъ','ыьэю','я'],
  en:['abc','def','ghi','jkl','mno','pqr','stu','vwx','yz'],
  fr:['abcàâç','deféèêë','ghiîï','jkl','mnoôœ','pqr','stuùûü','vwx','yzÿæ'],
  symbols:['123','456','789','0+-','.,?!','/:;@','_#&%','()[]{}',"'’\"=*"],
};
const phrases = {
  ru:['Да','Спасибо!','Буду через 5 минут','На связи','Уже в пути','Перезвоню позже'],
  fr:['Oui','Merci !','J’arrive dans 5 minutes','En route','Ça marche','Je rappelle plus tard'],
  en:['Yes','Thank you!','Be there in 5 minutes','On my way','Sounds good','I’ll call later'],
};
const words = {
  ru: `
    спасибо сегодня сейчас скоро созвонимся встреча встречаемся время вечером давайте
    договорились завтра здравствуйте готов готово хорошо минут минуту можно отлично отправлю
    подойду пожалуйста привет проверю прямо работе согласен уточню через ага адрес без билеты
    близко большая будет будем буду будешь быстро был была бумаги бывает вам вас ваше ваш вернусь
    вечер вижу вместе внимание внутри во вопрос вопросы воскресенье вчера где говорю город да
    дальше день дела делать деньги детали добрый долго дома домой дорога другой еду есть ещё жду
    здесь идти идея извини итак как когда конечно контакты которое кстати куда ладно лучше люди
    мало меня место метро могу моё мой надо напиши напишу наш наша наши недалеко нет новости
    нужен нужна нужно номер обед обычно один опять оставлю ответ отвечу отправил офис очень
    передам перепроверю письмо позже пока покажу понял поняла порядок после потом почему поэтому
    правильно прежде приеду пришли пришлю проблема прочитал пятница работа рядом раньше результат
    решили сказала сколько снова ссылка станция суббота такой там так телефон тебе тебя теперь
    туда удобно увидимся уже узнать утро утром фото хочу человек четыре что чтобы этот этап
  `.trim().split(/\s+/u),
  fr: `
    accord après arrive arrivée bientôt bonjour bonne chez demain déjà désolé disponible encore
    ensemble heure merci minutes maintenant plutôt prochain réponse réunion soir super téléphone
    viens voilà bon salut oui venir sommes suis besoin vous votre êtes faire fait plus jamais
    passer appelle appeler message envoyé reçu train métro gare matin journée moment équipe
    travail route retard avance près loin entrée porte code restaurant maison bureau place
    adresse parfait pourquoi quand bien heures prendre apporter voir aussi cela vraiment possible
    compris termine fini mardi jeudi vendredi semaine réponses
  `.trim().split(/\s+/u),
  en: `
    about afternoon almost already arrive available call check coming done evening great hello
    later meeting minutes morning please ready received sounds thanks thank there today tomorrow
    welcome will works yes ok okay good home station train reply message together next location
    address door office coffee lunch before after here need soon sure time travel work family
    sent phone mobile really where when which what that this have got get leave left arriving
    delayed expect tonight finish finished project question parking outside inside nearby again
    absolutely sorry busy free can could might must pick find perfect actually request share send
    link happy fine place street team confirm confirmed monday tuesday wednesday thursday friday
    weekend
  `.trim().split(/\s+/u),
};
const wordFiles = {
  ru: () => import('./wordlist-ru.js'),
  en: () => import('./wordlist-en.js'),
  fr: () => import('./wordlist-fr.js'),
};
const dictionaries = new Map();
const loadingDictionaries = new Map();

function lookupSpelling(word, alphabet) {
  const lower = word.toLowerCase().normalize('NFC');
  if (alphabet === 'fr') return lower.normalize('NFD').replace(/\p{M}/gu, '');
  return alphabet === 'ru' ? lower.replaceAll('ё', 'е') : lower;
}

function indexWords(alphabet, extra = '') {
  const keys = new Map(groups[alphabet].flatMap((group, i) => Array.from(group, letter => [letter, i])));
  const byLetter = new Map(), byGroup = new Map();
  function add(index, key, entry) {
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(entry);
  }
  const ranked = new Set(words[alphabet]);
  if (extra) for (const word of extra.split(/\s+/u)) ranked.add(word);
  for (const word of ranked) {
    const spelling = lookupSpelling(word, alphabet);
    const pattern = Array.from(word, letter => keys.get(letter)).join('');
    const entry = {word, spelling, pattern};
    add(byLetter, spelling[0], entry);
    add(byGroup, pattern[0], entry);
  }
  return {byLetter, byGroup, full: Boolean(extra)};
}

// Only the active keyboard loads its bundled list. The small vocabulary is available immediately.
export function prepareKeyboardWords(alphabet) {
  if (!Object.hasOwn(wordFiles, alphabet) || dictionaries.get(alphabet)?.full) return;
  if (!loadingDictionaries.has(alphabet)) {
    const loading = wordFiles[alphabet]().then(({default: list}) => {
      dictionaries.set(alphabet, indexWords(alphabet, list));
      return true;
    }).catch(() => false).finally(() => loadingDictionaries.delete(alphabet));
    loadingDictionaries.set(alphabet, loading);
  }
  return loadingDictionaries.get(alphabet);
}

export function wordChoices(alphabet, pattern, prefix = '') {
  if (!Object.hasOwn(wordFiles, alphabet) || !/^[0-8]{0,32}$/.test(pattern) || (!pattern && !prefix)) return [];
  if (!dictionaries.has(alphabet)) dictionaries.set(alphabet, indexWords(alphabet));
  const {byLetter, byGroup} = dictionaries.get(alphabet);
  const spelling = lookupSpelling(prefix, alphabet);
  const literal = prefix.toLowerCase().normalize('NFC');
  const bucket = spelling ? byLetter.get(spelling[0]) : byGroup.get(pattern[0]);
  if (!bucket) return [];
  const exact = [], longer = [];
  for (const entry of bucket) {
    if (entry.word === literal || !entry.spelling.startsWith(spelling) || !entry.pattern.startsWith(pattern, spelling.length)) continue;
    if (pattern && entry.pattern.length === spelling.length + pattern.length) {
      exact.push(entry.word);
      if (exact.length === 3) break;
    } else if (longer.length < 3) {
      longer.push(entry.word);
      if (!pattern && longer.length === 3) break;
    }
  }
  return exact.concat(longer).slice(0, 3);
}

const wordSegments = new Intl.Segmenter(undefined, { granularity: 'word' });
export function editableWords(draft) {
  return Array.from(wordSegments.segment(draft))
    .filter(part => part.isWordLike || /\p{Extended_Pictographic}/u.test(part.segment))
    .map(part => ({ text: part.segment, start: part.index, end: part.index + part.segment.length }));
}

export function previousWordStart(draft, cursor) {
  const parts = wordSegments.segment(draft);
  let start = cursor;
  while (start > 0) {
    const part = parts.containing(start - 1);
    if (/[\r\n\u2028\u2029]/u.test(part.segment)) return start === cursor ? part.index : start;
    start = part.index;
    if (part.isWordLike || !/^[\s\p{P}]+$/u.test(part.segment)) break;
  }
  return start;
}

export function insertWord(draft, cursor, word) {
  const before = draft.slice(0, cursor);
  const after = draft.slice(cursor);
  const lead = /[\p{L}\p{N}]$/u.test(before) ? ' ' : '';
  const tail = !after || /^[\p{L}\p{N}]/u.test(after) ? ' ' : '';
  return lead + word + tail;
}

export function dictatedInsert(draft,start,end,text,language) {
  if(end>start){
    // The selected range owns its text. Spaces, quotes and punctuation outside it stay in place.
    if(language && (start===0 || /[.!?…]\s+$/u.test(draft.slice(0,start))) && /^\p{Lu}/u.test(draft.slice(start,end)))
      return text.replace(/^\p{Ll}/u,c=>c.toLocaleUpperCase(language));
    return text;
  }
  const before=draft.slice(0,start),after=draft.slice(end);
  const lead=before && !/[\s\p{Ps}\p{Pi}'’/-]$/u.test(before) ? ' ' : '';
  const tail=after && !/^[\s\p{P}]/u.test(after) ? ' ' : '';
  return lead+text+tail;
}

export function boundary(value, cursor, direction) {
  if (direction < 0) return cursor > 0 ? graphemes.segment(value).containing(cursor - 1)?.index ?? 0 : 0;
  const next = graphemes.segment(value).containing(cursor);
  return next ? next.index + next.segment.length : value.length;
}
export function editRange(value, start, end, insert, limit = 4096) {
  const available = Math.max(0, limit - value.length + end - start);
  let safe=insert.slice(0,available);
  if (safe.length < insert.length) {
    const part=graphemes.segment(insert).containing(safe.length);
    if (part && part.index < safe.length) safe=safe.slice(0,part.index);
  }
  return {draft:value.slice(0,start)+safe+value.slice(end),cursor:start+safe.length};
}
export function draftWordPrefix(draft, cursor, alphabet, view) {
  if (!Object.hasOwn(wordFiles, alphabet) || view?.selection || /^[\p{L}\p{M}\p{N}_]/u.test(draft.slice(cursor))) return '';
  const match = /[\p{L}\p{M}]+$/u.exec(draft.slice(0, cursor));
  if (!match || (match.index && /[@#/_\p{N}]/u.test(draft[match.index - 1]))) return '';
  if ([...(view?.mentions || []), ...(view?.customEmoji || [])].some(r => r.offset < cursor && r.offset + r.length > match.index)) return '';
  const layout = groups[alphabet].join('');
  return Array.from(match[0].normalize('NFC').toLowerCase()).every(ch => layout.includes(ch)) ? match[0] : '';
}

function completionCase(word, prefix) {
  if (prefix.length > 1 && prefix === prefix.toUpperCase()) return word.toUpperCase();
  return prefix[0] !== prefix[0].toLowerCase() ? word[0].toUpperCase() + word.slice(1) : word;
}

function prefixChoices(prefix, cursor, alphabet, pattern = '') {
  return wordChoices(alphabet, pattern, prefix).map(word => ({
    word: completionCase(word, prefix), start: cursor - prefix.length, end: cursor,
  }));
}

export function completions(draft, cursor, alphabet, view) {
  const prefix = draftWordPrefix(draft, cursor, alphabet, view);
  return prefix ? prefixChoices(prefix, cursor, alphabet) : [];
}

// Match the longest beginning of a saved phrase immediately before the caret.
// Keep offsets in the original draft, including when accented text is decomposed.
export function matchingPhrases(view,draft,cursor,personal){
  if(!personal.length || view.selection || !['message','quickReply','albumCaption','editSent'].includes(view.target))return [];
  if(/^[\p{L}\p{M}\p{N}_]/u.test(draft.slice(cursor)))return [];
  const offset=Math.max(0,cursor-phraseLength),tail=draft.slice(offset,cursor);
  const fold=text=>text.normalize('NFC').toLowerCase();
  const limit=view.target==='albumCaption'?1024:4096;
  const after=draft.slice(cursor).match(/^[.,!?;:…]+/u)?.[0] || '';
  const entities=[...(view.customEmoji || []),...(view.mentions || [])];
  for(const word of tail.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu)){
    const start=offset+word.index;
    if(start && !/[\s(\[«“"]$/u.test(draft.slice(start-1,start)))continue;
    if(entities.some(r=>r.offset<cursor && r.offset+r.length>start))continue;
    const prefix=fold(draft.slice(start,cursor));
    if(!/[\p{L}\p{N}].*[\p{L}\p{N}]/su.test(prefix))continue;
    const matches=[];
    for(const {id,text} of personal){
      const candidate=fold(text);
      if(candidate===prefix || !candidate.startsWith(prefix))continue;
      // Share closing punctuation with the draft ("Спасибо!" before "!").
      let shared=0;
      for(let count=1;count<=Math.min(after.length,text.length);count++){
        if(text.endsWith(after.slice(0,count)))shared=count;
      }
      const end=cursor+shared;
      if(draft.length-end+start+text.length<=limit)matches.push({id,text,start,end});
    }
    if(matches.length)return matches;
  }
  return [];
}
const key=(label,action,value,disabled=false)=>({label,action,value,disabled});
function wordRows(view, layout, draft, cursor) {
  const pattern = view.pattern || '';
  const prefix = draftWordPrefix(draft, cursor, view.alphabet, view);
  const keys = [];
  if (view.spelling !== undefined) {
    const index = Array.from(view.spelling).length;
    const currentGroup = layout[Number(pattern[index])];
    if (currentGroup) {
      keys.push(Array.from(currentGroup, char => key(view.upper && !prefix && !index ? char.toUpperCase() : char, 'spellLetter', char)));
    }
    keys.push([key(t('Стереть символ'), 'unspell', undefined, !index), key(t('К вариантам'), 'endSpelling')]);
    return keys;
  }
  if (prefix) {
    let candidates = prefixChoices(prefix, cursor, view.alphabet, pattern);
    const fallback = pattern && !candidates.length;
    if (fallback) candidates = prefixChoices(prefix, cursor, view.alphabet);
    if (candidates.length) keys.push(candidates.map(c => ({
      ...key(c.word, 'completeWord', c), ...(fallback && {literalPrefix: prefix}),
    })));
  } else {
    const candidates = wordChoices(view.alphabet, pattern);
    if (candidates.length) keys.push(candidates.map(word => {
      const value = view.upper ? word[0].toUpperCase() + word.slice(1) : word;
      return key(value, 'insertWord', value);
    }));
  }
  for (let index = 0; index < layout.length; index += 3) {
    keys.push(layout.slice(index, index + 3).map((group, column) => key(group, 'wordGroup', index + column, pattern.length >= 32)));
  }
  if (pattern) keys.push([key(t('Уточнить буквы'), 'beginSpelling'), key(t('Стереть группу'), 'unpattern')]);
  keys.push([key(t('К клавиатуре'), 'section', 'keys')]);
  return keys;
}

function canSubmitDraft(view,draft){
  if(view.selection)return false;
  switch(view.target){
    case 'webText': return !view.field.closed && draft.length<=view.field.limit && (!view.field.insert || draft.length>0);
    case 'albumCaption': case 'tagName': case 'tagQuery': case 'mentionSearch': return true;
    case 'editSent': return draft!==view.edit.text && (view.edit.kind==='caption' || !!draft.trim());
    case 'digestName': return !!draft.trim() && [...draft.trim()].length<=48;
    case 'personalPhrase': return !!draft.trim() && draft.trim().length<=phraseLength;
    default: return !!draft.trim();
  }
}

export function composerRows(view,draft,cursor,busy,canPaste=false,business=false,personal=[],commands=[],peer) {
  const msg=['message','quickReply','editSent','albumCaption'].includes(view.target),lang=view.alphabet==='symbols'?view.lastAlphabet || language():view.alphabet || language();
  const layout=groups[view.alphabet] || groups.ru;
  const section=view.section || 'compose';
  const canDictate=view.dictation && !view.field?.closed;
  const dictate=()=>({...key(t('Продиктовать'),'dictate'),icon:'voiceReply'});
  const rows=[];
  const prefix=view.target==='message' && !view.selection && commandPrefix(draft,cursor);
  const matches=matchingCommands(commands,prefix);
  const suggestions=(section==='phraseMatches' || (section==='keys' && !prefix && view.group===undefined))
    ? matchingPhrases(view,draft,cursor,personal) : [];
  const phraseKey=s=>({...key(s.text,'completePhrase',s),description:t('Мои фразы')+' · '+s.text});
  const eraseKey=label=>({...key(label,'erase',undefined,!cursor && !view.selection),
    holdAction:'erasePreviousWord',holdHint:view.selection?undefined:t('Удержание · стереть слово')});
  if(section==='dictationReview' && ['message','quickReply'].includes(view.target)){
    const words=view.dictationReview?.text===draft ? view.dictationReview.words : [];
    if(words.length)rows.push(words.map(({offset,length})=>{
      const word=draft.slice(offset,offset+length);
      return key(t('Проверить «{word}»').replace('{word}',()=>word),'reviewWord',{start:offset,end:offset+length,word});
    }));
    rows.push([key(t('Отправить'),'submit',undefined,busy || !draft.trim()),key(t('Исправить слово'),'editWords',undefined,!draft.trim())],
      [key(t('К клавиатуре'),'section','keys'),key(t('Продиктовать'),'dictate')]);
  } else if(section==='phraseMatches'){
    const page=Math.min(view.phrasePage || 0,Math.max(0,Math.ceil(suggestions.length/4)-1));
    for(const s of suggestions.slice(page*4,page*4+4))rows.push([phraseKey(s)]);
    rows.push([...(page?[key(t('Предыдущие'),'phrasePage',page-1)]:[]),key(t('К клавиатуре'),'section','keys'),
      ...((page+1)*4<suggestions.length?[key(t('Следующие'),'phrasePage',page+1)]:[])]);
  } else if(section==='botCommands' && view.target==='message'){
    const page=Math.min(view.commandPage || 0,Math.max(0,Math.ceil(matches.length/4)-1));
    for(const cmd of matches.slice(page*4,page*4+4)){
      const value=commandText(cmd);
      rows.push([{...key(value,'completeCommand',value),commandDescription:cmd.description,commandBot:cmd.username,
        commandPortrait:cmd.portrait || (peer?.kind==='bot'?{id:peer.id,name:peer.name,photo:peer.photo}:undefined)}]);
    }
    const nav=[];
    if(page>0)nav.push(key(t('Предыдущие'),'commandPage',page-1));
    nav.push(key(t('К клавиатуре'),'section','keys'));
    if((page+1)*4<matches.length)nav.push(key(t('Следующие'),'commandPage',page+1));
    rows.push(nav);
  } else if(section==='delivery' && view.target==='message'){
    rows.push([key(t('Отправить без звука'),'silentSend')],
      [key(t('Через час'),'pickDelivery','hour'),key(t('Завтра в 09:00'),'pickDelivery','tomorrow')],
      [key(t('Выбрать время'),'pickDelivery','custom'),key(t('К клавиатуре'),'section','keys')]);
  } else if (section === 'marks') {
    const symbols = Array.from(groups.symbols.join('')).filter(char => !/^[0-9]$/.test(char));
    for (let i = 0; i < symbols.length; i += 6) rows.push(symbols.slice(i, i + 6).map(char => key(char, 'char', char)));
    rows.push([key('123','section','keys'),key(t('Буквы'),'alphabet',lang)]);
  } else if (section === 'words') {
    rows.push(...wordRows(view, layout, draft, cursor));
  } else if (section==='reviewReply' && view.target==='quickReply') {
    rows.push([key(t('Отправить'),'submit',undefined,busy || !draft.trim()), key(t('Изменить'),'section','compose')]);
  } else if (section==='removePhrase') {
    rows.push([key(t('Удалить фразу'),'confirmPhraseRemoval'),key(t('Отменить'),'back')]);
  } else if (section==='personal') {
    const page=Math.min(view.phrasePage || 0,Math.max(0,Math.ceil(personal.length/4)-1));
    const visible=personal.slice(page*4,page*4+4);
    for(const row of visible)rows.push([key(row.text,view.managePhrases?'editPhrase':'usePhrase',row)]);
    const nav=[];
    if(page)nav.push(key(t('Предыдущие'),'phrasePage',page-1));
    if((page+1)*4<personal.length)nav.push(key(t('Следующие'),'phrasePage',page+1));
    if(nav.length)rows.push(nav);
    if(view.dictation)rows.push([key(t('Надиктовать фразу'),'dictatePhrase',undefined,personal.length>=phraseLimit)]);
    rows.push([key(t('Добавить фразу'),'editPhrase',null,personal.length>=phraseLimit),
      ...(personal.length?[key(t(view.managePhrases?'Готово':'Изменить'),'managePhrases')]:[]),
      key(t('Назад'),'section','phrases')]);
  } else if (section==='phrases') {
    if(canDictate && view.target==='quickReply')rows.push([dictate()]);
    const options=phrases[lang].map(s=>key(s,'quickPhrase',s));
    if(personal.length)rows.push([key(personal[0].text,'usePhrase',personal[0])]);
    rows.push(options.slice(0,2),options.slice(2,4),options.slice(4),
      [key(t('Мои фразы'),'section','personal'),...(business?[key(t('Шаблоны Telegram'),'businessReplies')]:[]),key(t('К клавиатуре'),'section','keys')]);
  } else if(section==='edit') {
    rows.push([key(t('← Символ'),'cursorStep',-1,cursor===0 && !view.selection),key(t('Символ →'),'cursorStep',1,cursor===draft.length && !view.selection)],
      [key(t('В начало'),'cursorEdge','start',!cursor && !view.selection),key(t('В конец'),'cursorEdge','end',cursor===draft.length && !view.selection)],
      [key(t('Выделить всё'),'selectDraft',undefined,!draft),eraseKey(t(view.selection?'Стереть выделенное':'Стереть символ')),key(t('Отменить правку'),'undo',undefined,!view.undo?.length)],
      [key(t('Исправить слово'),'editWords',undefined,!draft.trim()),key(t('Новая строка'),'char','\n')],
      [...(['editSent','webText'].includes(view.target)?[key(t('Скопировать правку'),'copyEdit',undefined,!draft)]:[]),...(msg && view.draftPath?[key(t('Черновик Telegram'),'reviewCloudDraft'),key(t('Сохранить'),'saveCloudDraft',undefined,view.cloud?.editable===false)]:[]),
        key(t('К клавиатуре'),'section','keys')]);
  } else if (section==='keys' && view.group !== undefined && layout[view.group]) {
    const letters=Array.from(layout[view.group],s=>view.upper?s.toLocaleUpperCase():s);
    rows.push(letters.map(s=>key(s,'letter',s)),[key(t('Пробел'),'char',' '),eraseKey(t('Стереть символ'))],
      [key(t('К буквам'),'group')]);
  } else {
    const submit=['editSent','albumCaption','tagName','personalPhrase','digestName'].includes(view.target)?t('Сохранить'):view.target==='webText'?t(view.field.insert?'Вставить':'Готово'):view.target==='tagQuery'?t('Готово'):['mentionSearch','search','historySearch','forwardSearch','topicSearch'].includes(view.target)?t('Найти'):view.target==='bot'?t('Добавить'):t('Отправить');
    const speech=canDictate?[key(t('Язык диктовки'),'speechLanguage')]:[];
    const primary=view.field?.closed ? key(t('Скопировать правку'),'copyEdit',undefined,!draft) :
      key(submit,'submit',undefined,busy || !canSubmitDraft(view,draft));
    const phrasesButton=key(t('Быстрые ответы'),'section','phrases');
    const emojiButton=key(t('Эмодзи'),'view',{name:'emoji'});
    if(section==='compose'){
      const keyboard=key(t('Клавиатура'),'section','keys');
      rows.push([canDictate?dictate():keyboard,primary]);
      const methods=[...(msg?[phrasesButton,emojiButton]:[]),...(canDictate?[keyboard]:[])];
      if(methods.length)rows.push(methods);
    }else{
      rows.push([...(canDictate?[dictate()]:[]),...(msg?[phrasesButton]:[]),
        ...(view.alphabet!=='symbols'?[key(t('По словам'),'section','words')]:[]),primary]);
    }
    if (canPaste || draft || view.undo?.length || view.originalPhrase || view.canMention) {
      rows.push([...(view.canMention?[key('@ '+t('Упомянуть'),'openMentions')]:[]),...(canPaste ? [key(t('Вставить'),'paste')] : []), ...(draft || view.undo?.length ? [key(t('Правка'),'section','edit')] : []),
        ...(view.target==='personalPhrase' && draft.trim()?[key(t('Исправить слово'),'editWords')]:[]),
        ...(view.originalPhrase?[key(t('Удалить фразу'),'section','removePhrase')]:[]),
        ...(view.target==='message' && view.draftPath && draft.trim() ? [key(t('Варианты отправки'),'section','delivery')] : [])]);
    }
    if(matches.length){
      const commandsRow=[key(commandText(matches[0]),'completeCommand',commandText(matches[0])),
        ...(matches.length>1?[key(t(matches[0].username?'Команды ботов':'Команды бота')+' · '+matches.length,'section','botCommands')]:[])];
      rows.splice(section==='compose'?1:0,0,commandsRow);
    }else if(view.target==='message' && !draft && commands.length){
      if(section==='compose')rows.at(-1).push(key('/','char','/'));
      else rows[0].unshift(key('/','char','/'));
    }
    if(suggestions.length)rows.push([phraseKey(suggestions[0]),
      ...(suggestions.length>1?[key(t('Мои фразы')+' · '+suggestions.length,'section','phraseMatches')]:[])]);
    if(section==='keys' && !prefix){
      const probable=completions(draft,cursor,view.alphabet,view);
      if(probable.length)rows.unshift(probable.map(s=>key(s.word,'completeWord',s)));
    }
    if(section==='compose'){
      rows.push([...speech,key(t('Назад'),'back')]);
    }else if (view.alphabet === 'symbols') {
      for (const row of ['123','456','789']) rows.push(Array.from(row, digit => key(digit,'char',digit)));
      rows.push([key(t('Знаки'),'section','marks'),key('0','char','0'),eraseKey('⌫')]);
      rows.push([key(t('Буквы'),'alphabet',lang),key(t('Пробел'),'char',' '),...speech,key(t('Назад'),'back')]);
    } else {
      for(let i=0;i<layout.length;i+=3) rows.push(layout.slice(i,i+3).map((s,j)=>key(view.upper?s.toUpperCase():s,'group',i+j)));
      rows.push([key({ru:'EN',en:'FR',fr:'РУ'}[lang],'alphabet',{ru:'en',en:'fr',fr:'ru'}[lang]),
        key('123','alphabet','symbols'),key('⇧','case'),key(t('Пробел'),'char',' '),eraseKey('⌫')]);
      rows.push([...(msg?[emojiButton]:[]),...speech,key(t('Назад'),'back')]);
    }
  }
  if(view.target==='message' && view.cloud && (!view.cloud.editable || view.cloud.version!==view.baseVersion) && section!=='edit')
    rows.unshift([key(t('Сравнить черновики'),'reviewCloudDraft')]);
  return rows.map(row=>row.map(k=>busy?{...k,disabled:true}:k));
}
