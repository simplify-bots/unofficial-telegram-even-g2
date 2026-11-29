// Explicitly saved shortcuts belong to one remembered device session.
export const phraseLimit=12;
export const phraseLength=240;
export class PersonalPhrases {
  constructor(storage,locks){this.storage=storage;this.locks=locks;this.rows=[];this.scope=null;}
  configure(scope,persist,expires){
    if(this.scope!==scope){
      if(this.key)try{this.storage.removeItem(this.key);}catch{/* Storage is optional. */}
      this.rows=[];this.key=null;this.scope=scope;
    }
    if(!scope)return;
    const key='even-phrases:'+scope;
    if(persist && expires>Date.now()){
      this.expires=expires;
      if(this.key!==key){
        const temporary=this.rows;
        this.key=key;this.refresh();
        if(temporary.length && !this.rows.length){
          this.rows=temporary;
          try{this.storage.setItem(key,JSON.stringify({expires,rows:temporary}));}catch{this.key=null;}
        }
      }
    }else if(this.key){
      try{this.storage.removeItem(this.key);}catch{}
      this.key=null;
    }
  }
  refresh(){
    if(!this.key)return;
    try{
      const stored=JSON.parse(this.storage.getItem(this.key));
      this.rows=stored?.expires>Date.now() && Array.isArray(stored.rows) ? stored.rows.filter(r=>
        typeof r?.id==='string' && typeof r.text==='string' && r.text.trim() && r.text.length<=phraseLength
      ).slice(0,phraseLimit):[];
    }catch{/* Private-mode storage can be unavailable. */}
  }
  async update(previous,value){
    const scope=this.scope,key=this.key;
    const edit=()=>{
      if(!scope || this.scope!==scope || this.key!==key)throw Error('Открой фразы ещё раз.');
      if(key){
        if(this.expires<=Date.now())throw Error('Открой фразы ещё раз.');
        this.refresh();
      }
      const old=previous && this.rows.find(r=>r.id===previous.id);
      if(previous && old?.text!==previous.text)throw Error('Фраза уже изменилась. Открой её ещё раз.');
      const text=value===null?null:value.trim();
      if(text!==null && (!text || text.length>phraseLength))throw Error('Фраза должна содержать от 1 до 240 символов.');
      let next=this.rows.filter(r=>r!==old);
      if(text!==null){
        const duplicate=next.find(r=>r.text===text);
        if(!duplicate && next.length>=phraseLimit)throw Error('Можно сохранить до 12 фраз.');
        next=[{id:old?.id || duplicate?.id || crypto.randomUUID(),text},...next.filter(r=>r!==duplicate)];
      }
      if(key)try{this.storage.setItem(key,JSON.stringify({expires:this.expires,rows:next}));}
      catch{this.key=null;} // A full store still permits editing during this session.
      this.rows=next;
    };
    if(key && this.locks)return this.locks.request(key,edit);
    edit();
  }
}
