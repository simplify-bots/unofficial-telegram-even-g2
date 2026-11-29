// Playwright keeps this closure in one document. Only the explicitly opened field exports its value.
export function createFormEditor() {
  const maxEditLength = 4096;
  const newKey = () => Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  let current, fieldKey, draft, lastApplied;

  function activeField() {
    let element = document.activeElement;
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
    if (!element || element.matches(':disabled,[readonly],[aria-readonly=true]')) return null;
    const autocomplete = element.getAttribute('autocomplete') || '';
    if (/(?:^|\s)(?:current-password|new-password|one-time-code|cc-\S+)(?:\s|$)/i.test(autocomplete)) return null;
    if (element instanceof HTMLTextAreaElement) return element;
    if (element instanceof HTMLInputElement) {
      return ['text', 'search', 'tel', 'email', 'url'].includes(element.type) ? element : null;
    }
    return element.isContentEditable ? element : null;
  }

  function caret(element) {
    const selection = window.getSelection();
    if (!selection?.rangeCount || !element.contains(selection.anchorNode) || !element.contains(selection.focusNode)) return null;
    return [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset];
  }

  function labelText(node) {
    if (!node) return '';
    const label = node.cloneNode(true);
    label.querySelectorAll('input,textarea,select,script,style,[hidden]').forEach(child => child.remove());
    return label.textContent.trim();
  }

  return function fieldAction({action, token, text}) {
    const element = activeField();
    if (element !== current) {
      current = element;
      fieldKey = element ? newKey() : null;
      draft = null;
    }
    if (action === 'describe') return fieldKey;
    if (action === 'cancel') {
      if (draft?.token === token) draft = null;
      return {};
    }
    if (action === 'commit' && token && token === lastApplied) return {applied: true};
    if (!element) return {issue: 'changed'};

    const plain = element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement;
    if (action === 'begin') {
      if (token !== fieldKey) return {issue: 'changed'};
      const original = plain ? element.value : element.innerHTML;
      const insert = !plain || original.length > maxEditLength;
      const start = plain ? element.selectionStart : null;
      const end = plain ? element.selectionEnd : null;
      // Email and URL controls can lack a selection API. Never truncate their existing value.
      if (plain && insert && start == null) return {issue: 'long'};
      const retainedLength = insert && plain ? original.length - (end - start) : 0;
      const limit = plain && element.maxLength >= 0
        ? Math.min(maxEditLength, Math.max(0, element.maxLength - retainedLength)) : maxEditLength;
      const selection = plain ? null : caret(element);
      if (!plain && !selection) return {issue: 'changed'};
      const root = element.getRootNode();
      const referenced = (element.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)
        .map(id => root.getElementById(id)).filter(node => node && node !== element).map(labelText).join(' ');
      const label = referenced || element.getAttribute('aria-label') || labelText(element.labels?.[0]) || element.getAttribute('placeholder') || '';
      draft = {token: newKey(), original, insert, selection, start, end, limit};
      return {
        token: draft.token, insert, label: label.trim().slice(0, 80), limit,
        text: insert ? '' : original, cursor: insert ? 0 : end ?? original.length,
        selection: !insert && start != null && end > start ? {start, end} : null
      };
    }

    if (action !== 'commit' || !draft || draft.token !== token || typeof text !== 'string') return {issue: 'changed'};
    if (draft.original !== (plain ? element.value : element.innerHTML)) return {issue: 'changed'};
    const retainedLength = draft.insert && plain ? element.value.length - (draft.end - draft.start) : 0;
    if (text.length > draft.limit || (plain && element.maxLength >= 0 && text.length + retainedLength > element.maxLength)) {
      return {issue: 'long'};
    }

    if (draft.insert) {
      if (plain && (element.selectionStart !== draft.start || element.selectionEnd !== draft.end)) return {issue: 'changed'};
      if (!plain) {
        const now = caret(element);
        if (!now || now.some((part, i) => part !== draft.selection[i])) return {issue: 'changed'};
      }
      // Let the browser apply the text at the verified selection while retaining rich markup.
      if (text && !document.execCommand('insertText', false, text)) return {issue: 'changed'};
    } else if (element.value !== text) {
      // The native setter leaves framework-controlled inputs able to observe the replacement.
      const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, text);
      element.dispatchEvent(new InputEvent('input', {bubbles: true, composed: true, inputType: 'insertReplacementText', data: text}));
      element.dispatchEvent(new Event('change', {bubbles: true}));
    }
    draft = null;
    lastApplied = token;
    return {applied: true};
  };
}
