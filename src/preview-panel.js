// Browser controls use the same navigation handlers and menu entries as the G2.
export function bindPreviewPanel({preview,image,guest,actions,getFrame,activate,interruptVoice}) {
  const panel=preview.closest('.preview');
  const modes=panel.querySelectorAll('[data-preview-mode]');
  const modeKey='g2-preview-appearance';
  function setMode(mode) {
    panel.dataset.mode=mode;
    for (const button of modes) button.setAttribute('aria-pressed',String(button.dataset.previewMode===mode));
  }
  let mode=guest?'lens':'display';
  try {
    const saved=localStorage.getItem(modeKey);
    if (saved==='lens' || saved==='display') mode=saved;
  } catch { /* Storage is optional in a webview. */ }
  setMode(mode);
  for (const button of modes) button.addEventListener('click',()=>{
    setMode(button.dataset.previewMode);
    try { localStorage.setItem(modeKey,button.dataset.previewMode); } catch { /* In-memory choice is still active. */ }
  });

  const menu=panel.querySelector('#preview-menu');
  const trigger=panel.querySelector('[data-g2=menu]');
  let shown=null;
  let selected=0;
  function closeMenu(restoreFocus=false) {
    if (!shown) return;
    shown=null;
    menu.hidden=true;
    menu.replaceChildren();
    trigger.setAttribute('aria-expanded','false');
    if (restoreFocus) trigger.focus({preventScroll:true});
  }
  function select(index) {
    const count=menu.children.length;
    selected=(index+count)%count;
    for (const [i,item] of Array.from(menu.children).entries()) item.tabIndex=i===selected?0:-1;
    menu.children[selected].focus({preventScroll:true});
  }
  function openMenu() {
    if (shown) { closeMenu(true); return; }
    const frame=getFrame();
    if (!frame?.menu.length) return;
    shown=frame;
    interruptVoice();
    for (const item of frame.menu) {
      const button=document.createElement('button');
      button.type='button';
      button.setAttribute('role','menuitem');
      button.textContent=item.itemName;
      button.addEventListener('click',()=>{
        closeMenu();
        preview.focus({preventScroll:true});
        activate(item.itemID,frame);
      });
      menu.append(button);
    }
    trigger.setAttribute('aria-expanded','true');
    menu.hidden=false;
    select(0);
  }
  function saveScreenshot() {
    const link=document.createElement('a');
    link.href=image.toDataURL('image/png');
    link.download='even-g2-'+new Date().toISOString().replace(/[:.]/g,'-')+'.png';
    link.click();
  }
  const buttons={...actions,menu:openMenu,snapshot:saveScreenshot};
  for (const button of panel.querySelectorAll('[data-g2]')) {
    button.addEventListener('click',()=>{
      const name=button.dataset.g2;
      if (shown) {
        if (name==='up' || name==='down') { select(selected+(name==='up'?-1:1)); return; }
        if (name==='click') { menu.children[selected].click(); return; }
        if (name==='back') { closeMenu(true); return; }
        if (name==='hold') return;
        if (name==='chatMenu') closeMenu();
      }
      buttons[name]();
    });
  }
  if (menu) {
    const steps={ArrowDown:1,ArrowRight:1,ArrowUp:-1,ArrowLeft:-1};
    panel.addEventListener('keydown',event=>{
      if (!shown) return;
      if (Object.hasOwn(steps,event.key)) select(selected+steps[event.key]);
      else if (event.key==='Escape') closeMenu(true);
      else if (event.key==='Home') select(0);
      else if (event.key==='End') select(menu.children.length-1);
      else return;
      event.preventDefault();
    });
    document.addEventListener('pointerdown',event=>{
      if (!menu.contains(event.target) && !event.target.closest('[data-g2]')) closeMenu();
    });
    panel.addEventListener('focusout',event=>{
      if (event.relatedTarget && !panel.contains(event.relatedTarget)) closeMenu();
    });
  }
  return frame=>{
    if (trigger) trigger.disabled=!frame.menu.length;
    if (shown && (shown.menuKey!==frame.menuKey || shown.read?.key!==frame.read?.key)) closeMenu(true);
  };
}
