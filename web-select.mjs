// This closure runs in the browser that owns the field, including its shadow root.
export function openWebSelect(point) {
  function target(at) {
    const read = root => at ? root.elementFromPoint(at.x, at.y) : root.activeElement;
    let element = read(document);
    while (element?.shadowRoot) {
      const inside = read(element.shadowRoot);
      if (!inside || inside === element) break;
      element = inside;
    }
    return element;
  }

  const hit = target(point);
  let field = hit?.closest('select');
  if (!field && point && !hit?.closest('a[href], button, input, textarea, [role=button]')) {
    field = hit?.closest('label')?.control;
  }
  if (!(field instanceof HTMLSelectElement)) return null;

  function available() {
    return field.isConnected && !field.matches(':disabled,[aria-disabled=true]') &&
      !field.closest('[inert]') && field.checkVisibility({ visibilityProperty: true });
  }
  if (!available()) return null;
  field.focus({ preventScroll: true });
  if (target() !== field) return null;

  function options() {
    return Array.from(field.options).filter(option => {
      const parent = option.parentElement;
      return !option.closest('[hidden]') && getComputedStyle(option).display !== 'none' &&
        (!(parent instanceof HTMLOptGroupElement) || getComputedStyle(parent).display !== 'none');
    }).map(node => ({
      node, label: node.label.trim(), value: node.value, selected: node.selected,
      group: node.parentElement instanceof HTMLOptGroupElement ? node.parentElement.label : '',
      disabled: node.matches(':disabled,[aria-disabled=true]')
    }));
  }

  const original = options();
  const multiple = field.multiple;
  const token = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  const draft = new Set(original.filter(option => option.selected).map(option => option.node));
  const root = field.getRootNode();
  const referenced = (field.getAttribute('aria-labelledby') || '').split(/\s+/)
    .map(id => root.getElementById(id)?.textContent || '').join(' ').trim();
  const labelNode = field.labels?.[0]?.cloneNode(true);
  labelNode?.querySelectorAll('select,input,textarea,button,[hidden]').forEach(child => child.remove());
  const label = (referenced || field.getAttribute('aria-label') || labelNode?.textContent || '').trim().slice(0,160);
  const pageSize = 12;
  let offset = Math.floor(Math.max(0,original.findIndex(o => o.selected)) / pageSize) * pageSize;
  let closed = false;

  return ({ action, index, page, selected, token: key }) => {
    if (closed || !available() || field.multiple !== multiple || target() !== field) return null;
    // Cancellation must also work if the page changed under the sheet.
    if (action === 'cancel' && key === token) { closed = true; return null; }

    const current = options();
    const changed = current.length !== original.length || current.some((option,i) => {
      const previous = original[i];
      return option.node !== previous.node || option.label !== previous.label || option.group !== previous.group ||
        option.disabled !== previous.disabled || option.selected !== previous.selected || option.value !== previous.value;
    });
    if (changed) { closed = true; return null; }

    if (key === token) {
      if (action === 'page' && Number.isInteger(page) && page >= 0 && page * pageSize < current.length) {
        offset = page * pageSize;
      }
      const option = Number.isInteger(index) && index >= offset && index < offset + pageSize ? current[index] : null;
      const pick = action === 'pick' && option && !option.disabled;
      if (pick) {
        if (!multiple) draft.clear();
        if (!multiple || selected === true) draft.add(option.node);
        else if (selected === false) draft.delete(option.node);
      }
      if ((pick && !multiple) || (action === 'done' && multiple)) {
        closed = true;
        if (current.some(o => o.selected !== draft.has(o.node))) {
          if (multiple) {
            for (const o of current) o.node.selected = draft.has(o.node);
          } else field.selectedIndex = option.node.index;
          field.dispatchEvent(new Event('input',{ bubbles:true, composed:true }));
          field.dispatchEvent(new Event('change',{ bubbles:true }));
        }
        return null;
      }
    }

    return { token, label, multiple, offset, total: current.length, pageSize,
      options: current.slice(offset,offset+pageSize).map((o,i) => ({
        index: i+offset, label: o.label.slice(0,160), group: o.group.slice(0,80),
        disabled: o.disabled, selected: draft.has(o.node)
      }))
    };
  };
}
