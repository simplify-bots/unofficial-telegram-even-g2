import {language,t} from './i18n.js';

export function bindLanguagePicker(root,onChoose){
  const trigger=root.querySelector('#interface-language'),label=root.querySelector('#language-value');
  const menu=root.querySelector('[role="menu"]'),options=[...menu.querySelectorAll('[role="menuitemradio"]')];
  function position(){
    if(menu.hidden)return;
    const rect=trigger.getBoundingClientRect();
    const above=rect.top-16,below=document.documentElement.clientHeight-rect.bottom-16;
    const opensBelow=above<menu.scrollHeight+2 && below>above;
    menu.classList.toggle('opens-below',opensBelow);
    menu.style.maxHeight=Math.max(0,opensBelow?below:above)+'px';
  }
  function open(){
    menu.hidden=false;
    trigger.setAttribute('aria-expanded','true');
    position();
    menu.querySelector('[aria-checked="true"]').focus({preventScroll:true});
  }
  function close(returnFocus=false){
    menu.hidden=true;
    trigger.setAttribute('aria-expanded','false');
    if(returnFocus)trigger.focus({preventScroll:true});
  }
  trigger.addEventListener('click',()=>menu.hidden?open():close(true));
  trigger.addEventListener('keydown',event=>{
    if(event.key!=='ArrowDown' && event.key!=='ArrowUp')return;
    event.preventDefault();open();
  });
  menu.addEventListener('click',event=>{
    const option=event.target.closest('[role="menuitemradio"]');
    if(!option)return;
    close(true);onChoose(option.value);
  });
  menu.addEventListener('keydown',event=>{
    const index=options.indexOf(document.activeElement);
    let next;
    switch(event.key){
      case 'Escape':event.preventDefault();close(true);return;
      case 'Tab':close(true);return;
      case 'ArrowDown':next=(index+1)%options.length;break;
      case 'ArrowUp':next=(index+options.length-1)%options.length;break;
      case 'Home':next=0;break;
      case 'End':next=options.length-1;break;
      default:return;
    }
    event.preventDefault();options[next].focus();
  });
  document.addEventListener('focusin',event=>{if(!menu.hidden && !root.contains(event.target))close();});
  document.addEventListener('pointerdown',event=>{if(!menu.hidden && !root.contains(event.target))close();});
  window.addEventListener('scroll',position,{passive:true});
  window.addEventListener('resize',position);
  return function update(value){
    options[0].textContent=t('Язык устройства');
    for(const option of options)option.setAttribute('aria-checked',String(option.value===value));
    const selected=options.find(option=>option.value===value);
    label.textContent=selected.textContent;
    label.lang=selected.lang || language();
    trigger.setAttribute('aria-label',t('Язык интерфейса')+' · '+label.textContent);
  };
}
