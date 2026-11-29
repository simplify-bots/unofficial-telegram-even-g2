// Applied to the actual Mini App controls so hit testing, scrolling and keyboard focus
// all use the same layout as the captured image. The page owns the controls and their order.
export const miniLayoutStyle = `
  [data-even-mini-shell] { width: 100% !important; max-width: none !important; }
  [data-even-mini-content] {
    box-sizing: border-box !important; width: calc(100% - 52px) !important;
    margin-left: 0 !important; margin-right: auto !important;
  }
  [data-even-mini-rail] {
    inset: 3px 3px 3px auto !important; transform: none !important; transition: none !important;
    box-sizing: border-box !important; width: 46px !important; min-width: 0 !important;
    max-width: none !important; height: auto !important; min-height: 0 !important;
    max-height: none !important; padding: 2px !important; margin: 0 !important;
    display: grid !important; grid-template-columns: minmax(0, 1fr) !important;
    grid-template-rows: none !important; grid-auto-flow: row !important; grid-auto-rows: minmax(0, 1fr) !important;
    gap: 2px !important; align-items: stretch !important;
    border: 1px solid #777 !important; border-radius: 7px !important; background: #080808 !important;
    box-shadow: none !important; forced-color-adjust: none !important;
  }
  [data-even-mini-rail]::before, [data-even-mini-rail] > :is(button,a)::before {
    background: none !important; box-shadow: none !important;
  }
  [data-even-mini-rail] > :is(button,a) {
    box-sizing: border-box !important; width: 100% !important; height: 100% !important;
    min-height: 0 !important; min-width: 0 !important; padding: 0 !important; margin: 0 !important;
    border-radius: 4px !important; color: #eee !important; background: transparent !important; transition: none !important;
  }
  [data-even-mini-rail] > :is([aria-current]:not([aria-current=false]),[aria-selected=true],[aria-pressed=true]) {
    color: #fff !important; background: #222 !important; border-inline-start: 3px solid #eee !important;
  }
  [data-even-mini-rail] > :is(button,a) > :is(svg,img) { width: 21px !important; height: 21px !important; }
  [data-even-mini-rail] > :is(button,a) > svg { color: inherit !important; forced-color-adjust: none !important; }
  [data-even-mini-rail] > :is(button,a) > span:not(:empty) {
    inset: 1px 1px auto auto !important; min-width: 12px !important; height: 13px !important;
    font-size: 9px !important; line-height: 12px !important;
  }
  [data-even-mini-search-head] {
    position: relative !important; inset: auto !important; height: auto !important; min-height: 0 !important;
  }
  [data-even-mini-search-row] {
    position: relative !important; inset: auto !important; height: auto !important; min-height: 0 !important;
    display: flex !important; align-items: center !important; gap: 6px !important;
    padding: 3px 6px !important; clip-path: none !important; border-radius: 0 !important;
    box-shadow: none !important; background: Canvas !important;
  }
  [data-even-mini-search-row] > img {
    position: static !important; width: auto !important; max-width: 66px !important; height: 19px !important;
    margin: 0 !important; object-fit: contain !important; transform: none !important;
  }
  [data-even-mini-search-row] > :is(a,button) {
    position: relative !important; inset: auto !important; width: 32px !important; height: 32px !important;
  }
  [data-even-mini-search-field] {
    flex: 1 1 0 !important; min-width: 0 !important; height: 32px !important; min-height: 0 !important;
    margin: 0 !important; padding: 0 8px !important; gap: 6px !important; transform: none !important;
    border: 1px solid GrayText !important; border-radius: 6px !important;
  }
  [data-even-mini-search-field] input { min-width: 0 !important; font-size: 16px !important; }
  [data-even-mini-search-field] :is(button,svg) { max-height: 26px !important; max-width: 28px !important; }
  [data-even-mini-tiles] > :is(button,a) {
    box-sizing: border-box !important; display: grid !important; grid-template-rows: minmax(0,1fr) auto !important;
    height: clamp(70px, 34vh, 94px) !important; min-height: 0 !important; aspect-ratio: auto !important;
    padding: 0 !important; border: 1px solid GrayText !important; border-radius: 6px !important;
  }
  [data-even-mini-tiles] > :is(button,a) > :is(img,picture,span) {
    grid-area: 1 / 1 !important; position: static !important; width: 100% !important; height: 100% !important;
    min-height: 0 !important; object-fit: cover !important; overflow: hidden !important;
  }
  [data-even-mini-tiles] > :is(button,a) > :is(strong,b,h2,h3,h4) {
    grid-area: 2 / 1 !important; position: static !important; display: block !important;
    max-height: none !important; margin: 0 !important; padding: 2px 5px !important;
    font: 600 14px/1.12 sans-serif !important; text-align: start !important;
    color: CanvasText !important; background: Canvas !important; text-shadow: none !important;
  }
`;

export function adaptMiniLayout(css) {
  const key = Symbol.for('even.mini.layout');
  const previous = document[key];
  const desired = new Map();
  function mark(role, element) {
    if (!desired.has(role)) desired.set(role, new Set());
    desired.get(role).add(element);
  }
  const bounded = el => {
    const r = el.getBoundingClientRect();
    return r.height >= innerHeight * 0.7 && r.top < innerHeight * 0.25 && r.bottom > innerHeight * 0.7;
  };
  const excluded = 'dialog,[role=dialog],[inert],[aria-hidden=true]';
  const hasDirectText = el => Array.from(el.childNodes).some(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
  const readingArea = el => !el.closest(excluded) &&
    el.clientWidth > innerWidth * 0.45 && bounded(el) && getComputedStyle(el).visibility === 'visible';
  let main;
  if (css && innerWidth > innerHeight * 1.5) {
    main = Array.from(document.querySelectorAll('main,[role=main]')).find(readingArea);
    if (!main) for (const nav of document.querySelectorAll('nav,[role=navigation]')) {
      if (nav.closest(excluded) ||
          !['absolute','fixed'].includes(getComputedStyle(nav).position)) continue;
      // Some Mini Apps expose a navigation landmark but use a plain scrollable div for content.
      main = Array.from(nav.parentElement?.children ?? []).find(el => el !== nav && readingArea(el) &&
        ['auto','scroll'].includes(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight);
      if (main) break;
    }
  }

  if (main?.parentElement) {
    // A width-capped app frame has unused space on both sides of a viewport-height main.
    for (let el = main; el && el !== document.documentElement; el = el.parentElement) {
      const r = el.getBoundingClientRect();
      if (el.hasAttribute('data-even-mini-shell') ||
          (bounded(el) && r.left >= 12 && Math.abs(innerWidth - r.right - r.left) <= 4 &&
           el.parentElement.clientWidth > r.width + 20)) {
        mark('shell', el);
        break;
      }
    }
    // Only dock a sibling icon bar that floats over the reading area. Text menus,
    // checkout buttons, modal actions and navigation already built for landscape keep their layout.
    const area = main.getBoundingClientRect();
    for (const nav of main.parentElement.querySelectorAll(':scope > nav, :scope > [role=navigation]')) {
      const buttons = Array.from(nav.children);
      const style = getComputedStyle(nav), r = nav.getBoundingClientRect();
      if (nav.closest(excluded) || !['fixed','absolute'].includes(style.position) || r.height < 1 ||
          style.visibility === 'hidden' || style.pointerEvents === 'none' || style.opacity === '0' ||
          buttons.length < 2 || buttons.length > 5 || !buttons.every(el => el instanceof HTMLElement && el.matches('button,a[href]') &&
            el.querySelector('svg,img,[role=img]') && !el.innerText.replace(/[\s\d+]+/g, ''))) continue;
      if (style.position === 'absolute' && (!nav.offsetParent || !bounded(nav.offsetParent) ||
          nav.offsetParent.getBoundingClientRect().height > innerHeight + 8)) continue;
      if (!nav.hasAttribute('data-even-mini-rail') &&
          !(r.width >= area.width * 0.52 && r.width > r.height * 2 && r.top >= 0 && r.bottom >= innerHeight * 0.75 &&
            r.top < area.bottom && r.bottom <= innerHeight + 4)) continue;
      mark('content', main);
      mark('rail', nav);
      break;
    }
    // A simple sticky search masthead can share one row with its logo and actions.
    for (const input of main.querySelectorAll('input:not([type]),input[type=search],input[type=text]')) {
      const field = input.closest('label,[role=search],form');
      const row = field?.parentElement;
      const header = row?.parentElement;
      if (!header || input.closest(excluded) || !header.matches('header,section,[role=banner]') ||
          header.children.length !== 1 || row.children.length > 4 || hasDirectText(header) || hasDirectText(row) ||
          !Array.from(row.children).every(el => el === field || el.matches('img,button,a[href]')) ||
          field.querySelectorAll('input,select,textarea').length !== 1 ||
          (!header.hasAttribute('data-even-mini-search-head') && (getComputedStyle(header).position !== 'sticky' ||
            header.offsetHeight < innerHeight * 0.3))) continue;
      mark('search-head', header);
      mark('search-row', row);
      mark('search-field', field);
      break;
    }
    if (desired.size) {
      // Only reflow simple image-and-caption grids. Product cards with prices, extra
      // controls or a subscription overlay retain their complete original structure.
      for (const grid of main.querySelectorAll(':is(section,div,ul,[role=list]):has(> :is(button,a) > :is(strong,b,h2,h3,h4))')) {
        if (grid.closest(excluded) || getComputedStyle(grid).display !== 'grid' || grid.children.length < 2) continue;
        const plainTiles = Array.from(grid.children).every(tile => tile.matches('button,a[href]') &&
          tile.children.length === 2 && !hasDirectText(tile) && tile.querySelector(':scope > :is(strong,b,h2,h3,h4)') &&
          tile.querySelector(':scope > :is(img,picture,span)') && !tile.querySelector('button,input,select,a[href]'));
        if (plainTiles && (grid.hasAttribute('data-even-mini-tiles') ||
            getComputedStyle(grid.firstElementChild.querySelector('strong,b,h2,h3,h4')).position === 'absolute')) mark('tiles', grid);
      }
    }
  }
  if (!previous && !desired.size) return;
  const state = previous ?? { marks: new Map(), sheet: new CSSStyleSheet() };
  for (const [role, elements] of state.marks) for (const el of elements) {
    if (!desired.get(role)?.has(el)) el.removeAttribute('data-even-mini-' + role);
  }
  if (!desired.size) {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== state.sheet);
    delete document[key];
    return;
  }
  if (!previous) state.sheet.replaceSync(css);
  if (!document.adoptedStyleSheets.includes(state.sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, state.sheet];
  for (const [role, elements] of desired) for (const el of elements) {
    if (!el.hasAttribute('data-even-mini-' + role)) el.setAttribute('data-even-mini-' + role, '');
  }
  state.marks = desired;
  document[key] = state;
  return true;
}
