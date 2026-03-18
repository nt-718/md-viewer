// @ts-check
(function () {
    // @ts-ignore
    const vscode = acquireVsCodeApi();
    /** @type {HTMLDivElement} */
    const editor = /** @type {HTMLDivElement} */ (document.getElementById('editor'));

    const NL = '\n';
    const BT = '`';

    let isUpdatingFromExtension = false;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let debounceTimer = null;

    // --- Undo/Redo history ---

    /** @type {string[]} */
    const history = [];
    let historyIndex = -1;
    const MAX_HISTORY = 100;
    let lastSavedContent = '';

    /** Save the current editor state to the undo history. */
    function saveToHistory() {
        const currentContent = editor.innerHTML;
        if (currentContent === lastSavedContent) return;

        if (historyIndex < history.length - 1) {
            history.splice(historyIndex + 1);
        }

        history.push(currentContent);
        if (history.length > MAX_HISTORY) {
            history.shift();
        }
        historyIndex = history.length - 1;
        lastSavedContent = currentContent;
    }

    /** Undo the last change. */
    function undo() {
        if (historyIndex > 0) {
            historyIndex--;
            isUpdatingFromExtension = true;
            editor.innerHTML = history[historyIndex];
            lastSavedContent = history[historyIndex];
            isUpdatingFromExtension = false;
            syncToDocument();
        }
    }

    /** Redo the last undone change. */
    function redo() {
        if (historyIndex < history.length - 1) {
            historyIndex++;
            isUpdatingFromExtension = true;
            editor.innerHTML = history[historyIndex];
            lastSavedContent = history[historyIndex];
            isUpdatingFromExtension = false;
            syncToDocument();
        }
    }

    /** Convert editor HTML to markdown and send to the extension host. */
    function syncToDocument() {
        const markdown = htmlToMarkdown(editor);
        vscode.postMessage({
            type: 'update',
            content: markdown
        });
    }

    // Save initial state
    history.push(editor.innerHTML);
    historyIndex = 0;
    lastSavedContent = editor.innerHTML;
    updateTOC();

    // --- Keyboard shortcuts ---

    document.addEventListener('keydown', (e) => {
        // Strikethrough: Cmd+Shift+S (must be before passthrough block)
        if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 's') {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            toggleFormatting('del');
            return;
        }

        // Let common VS Code shortcuts pass through
        if (e.metaKey || e.ctrlKey) {
            const passthroughKeys = ['s', 'p', 'f', 'g', 'h', 'j', 'o', 'n', 'w'];
            if (passthroughKeys.includes(e.key.toLowerCase())) {
                return;
            }
        }

        if ((e.metaKey || e.ctrlKey) && e.key === 'z' && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            undo();
            return;
        }

        if ((e.metaKey || e.ctrlKey) && e.key === 'z' && e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            redo();
            return;
        }

        if ((e.metaKey || e.ctrlKey) && e.key === 'b') {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            toggleFormatting('strong');
            return;
        }

        if ((e.metaKey || e.ctrlKey) && e.key === 'i') {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            toggleFormatting('em');
            return;
        }

        if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            insertLink();
            return;
        }

        if ((e.metaKey || e.ctrlKey) && e.key === 'c') {
            const copied = copyAsMarkdown();
            if (copied) {
                e.preventDefault();
                e.stopPropagation();
                e.stopImmediatePropagation();
            }
            return;
        }

        if (e.key === 'Tab' && !e.shiftKey) {
            const li = getParentElement('li');
            if (li) {
                e.preventDefault();
                indentListItem(li);
                return;
            }
        }

        if (e.key === 'Tab' && e.shiftKey) {
            const li = getParentElement('li');
            if (li) {
                e.preventDefault();
                outdentListItem(li);
                return;
            }
        }

        if (e.key === 'Escape') {
            e.preventDefault();
            vscode.postMessage({ type: 'switchEditorMode' });
            return;
        }

        if (e.key === 'Enter' && !e.shiftKey) {
            if (handleCodeBlockShortcut()) {
                e.preventDefault();
                return;
            }

            const li = getParentElement('li');
            if (li) {
                // Task list item: Enter creates a new unchecked task item
                if (li.classList.contains('task-list-item')) {
                    const textContent = li.textContent.replace(/[\u200B\u00A0]/g, '').trim();
                    e.preventDefault();
                    if (textContent === '') {
                        outdentListItem(li);
                    } else {
                        const newLi = document.createElement('li');
                        newLi.className = 'task-list-item';
                        const cb = document.createElement('input');
                        cb.type = 'checkbox';
                        cb.setAttribute('data-task', '');
                        cb.setAttribute('contenteditable', 'false');
                        const textNode = document.createTextNode('\u200B');
                        newLi.appendChild(cb);
                        newLi.appendChild(textNode);
                        li.parentNode?.insertBefore(newLi, li.nextSibling);
                        const range = document.createRange();
                        range.setStart(textNode, 1);
                        range.collapse(true);
                        const sel = window.getSelection();
                        if (sel) { sel.removeAllRanges(); sel.addRange(range); }
                        triggerChange();
                    }
                    return;
                }

                const textContent = li.textContent.replace(/[\u200B\u00A0]/g, '').trim();
                if (textContent === '') {
                    e.preventDefault();
                    outdentListItem(li);
                    return;
                }
            }
        }

        if (e.key === 'Backspace') {
            const li = getParentElement('li');
            if (li) {
                const selection = window.getSelection();
                if (selection && selection.rangeCount > 0) {
                    const range = selection.getRangeAt(0);
                    if (range.collapsed && range.startOffset === 0) {
                        const isAtStart = (range.startContainer === li) ||
                            (range.startContainer.parentNode === li && range.startContainer === li.firstChild);
                        if (isAtStart) {
                            e.preventDefault();
                            outdentListItem(li);
                            return;
                        }
                    }
                }
            }
        }
    });

    // --- DOM helpers ---

    /**
     * Walk up the DOM tree to find a parent element with the given tag name.
     * @param {string} tagName - The tag name to search for (lowercase).
     * @returns {HTMLElement | null}
     */
    function getParentElement(tagName) {
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount) return null;

        let node = selection.anchorNode;
        while (node && node !== editor) {
            if (node.nodeType === Node.ELEMENT_NODE && /** @type {Element} */ (node).tagName.toLowerCase() === tagName) {
                return /** @type {HTMLElement} */ (node);
            }
            node = node.parentNode;
        }
        return null;
    }

    /**
     * Check if the current selection is inside a formatting element (strong/em).
     * @param {string} tagName - 'strong' or 'em'
     * @returns {HTMLElement | null}
     */
    function getFormattingParent(tagName) {
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount) return null;

        let node = selection.anchorNode;
        if (node && node.nodeType === Node.TEXT_NODE) {
            node = node.parentNode;
        }

        while (node && node !== editor) {
            if (node.nodeType === Node.ELEMENT_NODE) {
                const nodeName = /** @type {Element} */ (node).tagName.toLowerCase();
                if (nodeName === tagName ||
                    (tagName === 'strong' && nodeName === 'b') ||
                    (tagName === 'em' && nodeName === 'i') ||
                    (tagName === 'del' && nodeName === 's')) {
                    return /** @type {HTMLElement} */ (node);
                }
            }
            node = node.parentNode;
        }
        return null;
    }

    // --- Formatting ---

    /**
     * Toggle inline formatting (bold/italic). Wraps if not formatted, unwraps if already.
     * @param {string} tag - 'strong' or 'em'
     */
    function toggleFormatting(tag) {
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount) return;

        const range = selection.getRangeAt(0);
        const selectedText = range.toString();
        if (!selectedText) return;

        const existingFormat = getFormattingParent(tag);

        if (existingFormat) {
            const parent = existingFormat.parentNode;
            if (parent) {
                while (existingFormat.firstChild) {
                    parent.insertBefore(existingFormat.firstChild, existingFormat);
                }
                parent.removeChild(existingFormat);
                triggerChange();
            }
            return;
        }

        const wrapper = document.createElement(tag);
        try {
            range.surroundContents(wrapper);
        } catch (_e) {
            wrapper.appendChild(range.extractContents());
            range.insertNode(wrapper);
        }
        triggerChange();
    }

    /** Prompt the user for a URL and insert a link at the current selection. */
    function insertLink() {
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount) return;

        const range = selection.getRangeAt(0);
        const selectedText = range.toString() || 'Link text';

        const url = prompt('Enter URL:', 'https://');
        if (url) {
            const link = document.createElement('a');
            link.href = url;
            link.textContent = selectedText;
            range.deleteContents();
            range.insertNode(link);
            triggerChange();
        }
    }

    /**
     * Copy selected content as markdown to the clipboard via the extension host.
     * @returns {boolean} True if content was copied, false if no selection.
     */
    function copyAsMarkdown() {
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount) return false;

        const range = selection.getRangeAt(0);
        if (range.collapsed) return false;

        const container = document.createElement('div');
        container.appendChild(range.cloneContents());
        const markdown = htmlToMarkdown(container).trim();

        if (markdown) {
            vscode.postMessage({ type: 'copyMarkdown', content: markdown });
            return true;
        }
        return false;
    }

    // --- Block-level shortcuts ---

    /**
     * Detect ``` at the start of a line and convert to a code block.
     * @returns {boolean} True if a code block was created.
     */
    function handleCodeBlockShortcut() {
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount) return false;

        const range = selection.getRangeAt(0);
        const node = range.startContainer;
        if (node.nodeType !== Node.TEXT_NODE) return false;

        const text = node.textContent || '';
        if (text.trim() === '```' || text.trim().match(/^```\w*$/)) {
            let blockParent = node.parentNode;
            while (blockParent && blockParent !== editor &&
                !['P', 'DIV'].includes(/** @type {Element} */ (blockParent).tagName)) {
                blockParent = blockParent.parentNode;
            }
            if (!blockParent || blockParent === editor) return false;

            const pre = document.createElement('pre');
            const code = document.createElement('code');
            code.textContent = '\u200B';
            pre.appendChild(code);

            /** @type {Element} */ (blockParent).parentNode?.replaceChild(pre, blockParent);

            const newRange = document.createRange();
            newRange.setStart(code.firstChild || code, 1);
            newRange.collapse(true);
            selection.removeAllRanges();
            selection.addRange(newRange);

            triggerChange();
            return true;
        }

        return false;
    }

    // --- List manipulation ---

    /**
     * Indent a list item by nesting it under the previous sibling.
     * @param {HTMLElement} li
     */
    function indentListItem(li) {
        const parent = li.parentNode;
        const prevLi = li.previousElementSibling;
        if (!prevLi || !parent) return;

        let nestedList = prevLi.querySelector('ul, ol');
        if (!nestedList) {
            nestedList = document.createElement(/** @type {Element} */ (parent).tagName.toLowerCase());
            prevLi.appendChild(nestedList);
        }

        nestedList.appendChild(li);
        triggerChange();
    }

    /**
     * Outdent a list item. If top-level, converts to a paragraph.
     * @param {HTMLElement} li
     */
    function outdentListItem(li) {
        const parent = li.parentNode;
        if (!parent) return;

        const grandparent = parent.parentNode;

        if (grandparent && /** @type {Element} */ (grandparent).tagName?.toLowerCase() === 'li') {
            const greatGrandparent = grandparent.parentNode;
            if (greatGrandparent) {
                greatGrandparent.insertBefore(li, grandparent.nextSibling);
            }
            if (/** @type {Element} */ (parent).children.length === 0) {
                parent.remove();
            }
        } else {
            exitList(li);
            return;
        }

        triggerChange();
    }

    /**
     * Remove a list item from its list and convert it to a paragraph.
     * @param {HTMLElement} li
     */
    function exitList(li) {
        const list = li.parentNode;
        if (!list) return;
        const parentOfList = list.parentNode;

        const items = Array.from(/** @type {Element} */ (list).children);
        const index = items.indexOf(li);

        const p = document.createElement('p');
        p.innerHTML = '<br>';

        if (parentOfList === editor) {
            parentOfList.insertBefore(p, list.nextSibling);

            const afterItems = items.slice(index + 1);
            if (afterItems.length > 0) {
                const newList = document.createElement(/** @type {Element} */ (list).tagName);
                afterItems.forEach(item => newList.appendChild(item));
                parentOfList.insertBefore(newList, p.nextSibling);
            }
        } else if (parentOfList) {
            parentOfList.insertBefore(p, list.nextSibling);
        }

        li.remove();
        if (/** @type {Element} */ (list).children.length === 0) {
            list.remove();
        }

        const selection = window.getSelection();
        if (selection) {
            const range = document.createRange();
            range.setStart(p, 0);
            range.collapse(true);
            selection.removeAllRanges();
            selection.addRange(range);
        }

        triggerChange();
    }

    // --- Core sync ---

    /** Save to history and sync changes to the extension host. */
    function triggerChange() {
        saveToHistory();
        syncToDocument();
        updateTOC();
    }

    /** Build and inject a table of contents into all [data-toc] elements. */
    function updateTOC() {
        const tocElements = editor.querySelectorAll('[data-toc]');
        if (tocElements.length === 0) return;

        const headings = Array.from(editor.querySelectorAll('h1, h2, h3, h4, h5, h6'))
            .filter(h => !h.closest('[data-toc]'));

        if (headings.length === 0) {
            tocElements.forEach(toc => { toc.innerHTML = '<em class="toc-empty">見出しがありません</em>'; });
            return;
        }

        const minLevel = Math.min(...headings.map(h => parseInt(h.tagName[1])));
        let html = '<ul class="toc-list">';
        headings.forEach(h => {
            const level = parseInt(h.tagName[1]);
            const indent = level - minLevel;
            const text = h.textContent || '';
            html += `<li style="padding-left:${indent * 1.2}em">${text}</li>`;
        });
        html += '</ul>';

        tocElements.forEach(toc => { toc.innerHTML = html; });
    }

    // --- HTML to Markdown conversion ---

    /**
     * Convert an HTML element tree to Markdown text.
     * @param {HTMLElement} element - Root element to convert.
     * @returns {string} Markdown text.
     */
    function htmlToMarkdown(element) {
        let md = '';

        /**
         * @param {HTMLElement} li
         * @returns {number}
         */
        function getListDepth(li) {
            let depth = 0;
            let node = li.parentNode;
            while (node && node !== element) {
                if (/** @type {Element} */ (node).tagName &&
                    (/** @type {Element} */ (node).tagName.toLowerCase() === 'ul' ||
                     /** @type {Element} */ (node).tagName.toLowerCase() === 'ol')) {
                    depth++;
                }
                node = node.parentNode;
            }
            return Math.max(0, depth - 1);
        }

        /**
         * @param {Node} node
         * @returns {string}
         */
        function processNode(node) {
            if (node.nodeType === Node.TEXT_NODE) {
                return node.textContent || '';
            }

            if (node.nodeType !== Node.ELEMENT_NODE) {
                return '';
            }

            const el = /** @type {HTMLElement} */ (node);
            const tag = el.tagName.toLowerCase();
            let content = '';

            for (const child of el.childNodes) {
                content += processNode(child);
            }

            switch (tag) {
                case 'h1': return '# ' + content.trim() + NL + NL;
                case 'h2': return '## ' + content.trim() + NL + NL;
                case 'h3': return '### ' + content.trim() + NL + NL;
                case 'h4': return '#### ' + content.trim() + NL + NL;
                case 'h5': return '##### ' + content.trim() + NL + NL;
                case 'h6': return '###### ' + content.trim() + NL + NL;
                case 'p': {
                    if (el.classList.contains('footnote-def')) {
                        const fnId = el.getAttribute('data-footnote-id') || '';
                        let defText = '';
                        for (const child of el.childNodes) {
                            if (child.nodeType === Node.TEXT_NODE) {
                                defText += child.textContent;
                            } else if (child.nodeType === Node.ELEMENT_NODE &&
                                       /** @type {Element} */ (child).tagName.toLowerCase() !== 'sup') {
                                defText += processNode(child);
                            }
                        }
                        return '[^' + fnId + ']: ' + defText.trim() + NL + NL;
                    }
                    return content.trim() + NL + NL;
                }
                case 'br': return NL;
                case 'strong':
                case 'b': return '**' + content + '**';
                case 'em':
                case 'i': return '*' + content + '*';
                case 'del':
                case 's': return '~~' + content + '~~';
                case 'mark': return '==' + content + '==';
                case 'code':
                    if (el.parentNode && /** @type {Element} */ (el.parentNode).tagName?.toLowerCase() === 'pre') {
                        return content;
                    }
                    return BT + content + BT;
                case 'pre': {
                    const codeEl = el.querySelector('code');
                    const codeContent = codeEl ? codeEl.textContent : content;
                    return NL + BT + BT + BT + NL + (codeContent || '').trim() + NL + BT + BT + BT + NL + NL;
                }
                case 'blockquote':
                    return content.trim().split(NL).map(line => '> ' + line).join(NL) + NL + NL;
                case 'ul':
                case 'ol':
                    return content;
                case 'li': {
                    const parent = el.parentNode;
                    const depth = getListDepth(el);
                    const indent = '  '.repeat(depth);

                    // Task list item
                    const taskCheckbox = el.querySelector('input[data-task]');
                    if (taskCheckbox) {
                        const isChecked = /** @type {HTMLInputElement} */ (taskCheckbox).checked;
                        let taskText = '';
                        let taskNested = '';
                        for (const child of el.childNodes) {
                            if (child.nodeType === Node.TEXT_NODE) {
                                taskText += child.textContent;
                            } else if (child.nodeType === Node.ELEMENT_NODE) {
                                const childTag = /** @type {Element} */ (child).tagName.toLowerCase();
                                if (childTag === 'ul' || childTag === 'ol') {
                                    taskNested += processNode(child);
                                } else if (childTag !== 'input') {
                                    taskText += processNode(child);
                                }
                            }
                        }
                        return indent + (isChecked ? '- [x] ' : '- [ ] ') + taskText.trim() + NL + taskNested;
                    }

                    let liText = '';
                    for (const child of el.childNodes) {
                        if (child.nodeType === Node.TEXT_NODE) {
                            liText += child.textContent;
                        } else if (child.nodeType === Node.ELEMENT_NODE) {
                            const childTag = /** @type {Element} */ (child).tagName.toLowerCase();
                            if (childTag !== 'ul' && childTag !== 'ol') {
                                liText += processNode(child);
                            }
                        }
                    }

                    let nestedContent = '';
                    for (const child of el.childNodes) {
                        if (child.nodeType === Node.ELEMENT_NODE) {
                            const childTag = /** @type {Element} */ (child).tagName.toLowerCase();
                            if (childTag === 'ul' || childTag === 'ol') {
                                nestedContent += processNode(child);
                            }
                        }
                    }

                    if (parent && /** @type {Element} */ (parent).tagName?.toLowerCase() === 'ol') {
                        const siblings = Array.from(/** @type {Element} */ (parent).children)
                            .filter(c => c.tagName.toLowerCase() === 'li');
                        const idx = siblings.indexOf(el) + 1;
                        return indent + idx + '. ' + liText.trim() + NL + nestedContent;
                    }
                    return indent + '- ' + liText.trim() + NL + nestedContent;
                }
                case 'sup':
                    if (el.classList.contains('footnote-ref')) {
                        const fnId = el.getAttribute('data-footnote-id') || '';
                        return '[^' + fnId + ']';
                    }
                    return content;
                case 'details': {
                    const openAttr = el.hasAttribute('open') ? ' open' : '';
                    return '<details' + openAttr + '>\n' + content.trim() + '\n</details>\n\n';
                }
                case 'summary':
                    return '<summary>' + content.trim() + '</summary>\n';
                case 'a': {
                    const href = el.getAttribute('href') || '';
                    return '[' + content + '](' + href + ')';
                }
                case 'img': {
                    const src = el.getAttribute('data-original-src') || el.getAttribute('src') || '';
                    const alt = el.getAttribute('alt') || '';
                    return '![' + alt + '](' + src + ')';
                }
                case 'hr': return NL + '---' + NL + NL;
                case 'table': {
                    let tableOut = '';
                    for (const child of el.childNodes) {
                        if (child.nodeType === Node.ELEMENT_NODE) tableOut += processNode(child);
                    }
                    return tableOut;
                }
                case 'thead': {
                    let headerOutput = '';
                    for (const child of el.childNodes) {
                        if (child.nodeType === Node.ELEMENT_NODE) headerOutput += processNode(child);
                    }
                    const firstRow = el.querySelector('tr');
                    if (firstRow) {
                        const colCount = firstRow.querySelectorAll('th, td').length;
                        headerOutput += '|' + Array(colCount).fill(' --- ').join('|') + '|' + NL;
                    }
                    return headerOutput;
                }
                case 'tbody': {
                    let tbodyOut = '';
                    for (const child of el.childNodes) {
                        if (child.nodeType === Node.ELEMENT_NODE) tbodyOut += processNode(child);
                    }
                    return tbodyOut;
                }
                case 'tr': {
                    let rowOut = '';
                    for (const child of el.childNodes) {
                        if (child.nodeType === Node.ELEMENT_NODE) rowOut += processNode(child);
                    }
                    return '|' + rowOut + NL;
                }
                case 'th':
                case 'td':
                    return ' ' + content.trim() + ' |';
                case 'div':
                    if (el.classList.contains('math-block')) {
                        const math = el.getAttribute('data-math') || '';
                        return NL + '$$' + math + '$$' + NL + NL;
                    }
                    if (el.hasAttribute('data-toc')) {
                        return '[TOC]' + NL + NL;
                    }
                    return content + NL;
                case 'span':
                    if (el.classList.contains('math-inline')) {
                        const math = el.getAttribute('data-math') || '';
                        return '$' + math + '$';
                    }
                    return content;
                default:
                    return content;
            }
        }

        for (const child of element.childNodes) {
            md += processNode(child);
        }

        return md.replace(/\n{3,}/g, '\n\n').trim();
    }

    // --- Input handling ---

    /** @type {ReturnType<typeof setTimeout> | null} */
    let historyDebounceTimer = null;

    editor.addEventListener('input', () => {
        if (isUpdatingFromExtension) return;

        handleMarkdownShortcut();

        if (historyDebounceTimer) clearTimeout(historyDebounceTimer);
        historyDebounceTimer = setTimeout(saveToHistory, 500);

        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
            syncToDocument();
        }, 300);
    });

    /**
     * Detect markdown syntax at the start of a line and auto-convert to
     * the corresponding HTML element (headings, lists, blockquotes).
     */
    function handleMarkdownShortcut() {
        const selection = window.getSelection();
        if (!selection || !selection.rangeCount) return;

        const range = selection.getRangeAt(0);
        const node = range.startContainer;
        if (node.nodeType !== Node.TEXT_NODE) return;

        const text = node.textContent || '';
        const cursorPos = range.startOffset;

        const textBeforeCursor = text.substring(0, cursorPos);
        const textAfterCursor = text.substring(cursorPos);

        /** @type {Array<{prefix: string, tag: string, isList?: boolean}>} */
        const patterns = [
            { prefix: '###### ', tag: 'h6' },
            { prefix: '##### ', tag: 'h5' },
            { prefix: '#### ', tag: 'h4' },
            { prefix: '### ', tag: 'h3' },
            { prefix: '## ', tag: 'h2' },
            { prefix: '# ', tag: 'h1' },
            { prefix: '- ', tag: 'ul', isList: true },
            { prefix: '* ', tag: 'ul', isList: true },
            { prefix: '> ', tag: 'blockquote' },
        ];

        const cleanTextBeforeCursor = textBeforeCursor.replace(/\u200B/g, '').replace(/\u00A0/g, ' ');

        const numberedListMatch = cleanTextBeforeCursor.match(/^(\d+)\. /);
        if (numberedListMatch) {
            patterns.push({ prefix: numberedListMatch[0], tag: 'ol', isList: true });
        }

        for (const pattern of patterns) {
            if (cleanTextBeforeCursor === pattern.prefix) {
                let blockParent = node.parentNode;

                while (blockParent && blockParent !== editor &&
                    !['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI'].includes(
                        /** @type {Element} */ (blockParent).tagName
                    )) {
                    blockParent = blockParent.parentNode;
                }

                if (!blockParent) return;

                let newElement;
                if (pattern.isList) {
                    const list = document.createElement(pattern.tag);
                    const li = document.createElement('li');
                    li.textContent = '\u200B' + textAfterCursor;
                    list.appendChild(li);
                    newElement = list;
                } else if (pattern.tag === 'blockquote') {
                    newElement = document.createElement('blockquote');
                    const p = document.createElement('p');
                    p.textContent = '\u200B' + textAfterCursor;
                    newElement.appendChild(p);
                } else {
                    newElement = document.createElement(pattern.tag);
                    newElement.textContent = '\u200B' + textAfterCursor;
                }

                if (blockParent === editor) {
                    editor.replaceChild(newElement, node);
                } else if (blockParent.parentNode) {
                    blockParent.parentNode.replaceChild(newElement, blockParent);
                }

                const newRange = document.createRange();
                if (pattern.isList) {
                    const li = newElement.querySelector('li');
                    if (li) newRange.setStart(li.firstChild || li, 0);
                } else if (pattern.tag === 'blockquote') {
                    const p = newElement.querySelector('p');
                    if (p) newRange.setStart(p, 0);
                } else {
                    newRange.setStart(newElement.firstChild || newElement, 0);
                }

                newRange.collapse(true);
                selection.removeAllRanges();
                selection.addRange(newRange);

                triggerChange();
                return;
            }
        }
    }

    // --- External updates ---
    
    editor.addEventListener('click', (e) => {
        try {
            // Handle task list checkbox toggle
            if (e.target instanceof HTMLInputElement && e.target.type === 'checkbox' && e.target.hasAttribute('data-task')) {
                // checked state is already toggled by the browser click
                triggerChange();
                return;
            }

            // Find the closest anchor tag in the event path
            const anchor = /** @type {HTMLElement} */ (e.target instanceof Element ? e.target.closest('a') : null);
            if (anchor) {
                // Require Cmd/Ctrl to open links in edit mode
                if (e.metaKey || e.ctrlKey) {
                    e.preventDefault();
                    const href = anchor.getAttribute('data-original-href') || anchor.getAttribute('href');
                    if (href) {
                        vscode.postMessage({
                            type: 'openLink',
                            href: href
                        });
                    }
                }
            }
        } catch (err) {
            console.error('Error handling click:', err);
        }
    });

    window.addEventListener('message', (event) => {
        const message = event.data;
        if (message.type === 'externalUpdate') {
            isUpdatingFromExtension = true;
            editor.innerHTML = message.html;
            saveToHistory();
            lastSavedContent = editor.innerHTML;
            isUpdatingFromExtension = false;
            updateTOC();
        }
    });

})();
