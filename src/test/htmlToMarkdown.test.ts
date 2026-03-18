/**
 * Basic tests for the htmlToMarkdown conversion logic.
 *
 * These tests run in Node.js using the JSDOM-like approach — we extract the
 * pure conversion logic and test it with mock DOM elements.
 *
 * Run: npx ts-node src/test/htmlToMarkdown.test.ts
 * (or integrate with a test runner of your choice)
 */

import * as assert from 'assert';

// --- Minimal DOM simulation for Node.js ---

class MockNode {
    static TEXT_NODE = 3;
    static ELEMENT_NODE = 1;
    nodeType: number;
    private _textContent: string;
    parentNode: MockNode | null = null;
    childNodes: MockNode[] = [];
    tagName: string = '';

    constructor(nodeType: number, content: string = '') {
        this.nodeType = nodeType;
        this._textContent = content;
    }

    get textContent(): string {
        if (this.nodeType === MockNode.TEXT_NODE) {
            return this._textContent;
        }
        // For element nodes, cascade through children like real DOM
        return this.childNodes.map(c => c.textContent).join('');
    }

    set textContent(value: string) {
        this._textContent = value;
    }

    getAttribute(name: string): string | null {
        return (this as any)['_attr_' + name] ?? null;
    }

    setAttribute(name: string, value: string): void {
        (this as any)['_attr_' + name] = value;
    }

    querySelector(selector: string): MockNode | null {
        for (const child of this.childNodes) {
            if (child.tagName.toLowerCase() === selector) return child;
            const found = child.querySelector(selector);
            if (found) return found;
        }
        return null;
    }

    querySelectorAll(selector: string): MockNode[] {
        const results: MockNode[] = [];
        const tags = selector.split(',').map(s => s.trim().toLowerCase());
        for (const child of this.childNodes) {
            if (tags.includes(child.tagName.toLowerCase())) results.push(child);
            results.push(...child.querySelectorAll(selector));
        }
        return results;
    }

    get children(): MockNode[] {
        return this.childNodes.filter(c => c.nodeType === MockNode.ELEMENT_NODE);
    }

    get firstChild(): MockNode | null {
        return this.childNodes[0] || null;
    }
}

function text(content: string): MockNode {
    return new MockNode(MockNode.TEXT_NODE, content);
}

function el(tag: string, ...children: MockNode[]): MockNode {
    const node = new MockNode(MockNode.ELEMENT_NODE);
    node.tagName = tag.toUpperCase();
    node.childNodes = children;
    children.forEach(c => c.parentNode = node);
    return node;
}

function attr(node: MockNode, name: string, value: string): MockNode {
    node.setAttribute(name, value);
    return node;
}

// --- Extracted htmlToMarkdown logic (mirrors editor.js) ---

function htmlToMarkdown(element: MockNode): string {
    const NL = '\n';
    const BT = '`';
    let md = '';

    function getListDepth(li: MockNode): number {
        let depth = 0;
        let node = li.parentNode;
        while (node && node !== element) {
            if (node.tagName && (node.tagName.toLowerCase() === 'ul' || node.tagName.toLowerCase() === 'ol')) {
                depth++;
            }
            node = node.parentNode;
        }
        return Math.max(0, depth - 1);
    }

    function processNode(node: MockNode): string {
        if (node.nodeType === MockNode.TEXT_NODE) {
            return node.textContent || '';
        }
        if (node.nodeType !== MockNode.ELEMENT_NODE) {
            return '';
        }

        const tag = node.tagName.toLowerCase();
        let content = '';
        for (const child of node.childNodes) {
            content += processNode(child);
        }

        switch (tag) {
            case 'h1': return '# ' + content.trim() + NL + NL;
            case 'h2': return '## ' + content.trim() + NL + NL;
            case 'h3': return '### ' + content.trim() + NL + NL;
            case 'p': return content.trim() + NL + NL;
            case 'strong':
            case 'b': return '**' + content + '**';
            case 'em':
            case 'i': return '*' + content + '*';
            case 'code':
                if (node.parentNode && node.parentNode.tagName?.toLowerCase() === 'pre') {
                    return content;
                }
                return BT + content + BT;
            case 'pre': {
                const codeEl = node.querySelector('code');
                const codeContent = codeEl ? codeEl.textContent : content;
                return NL + BT + BT + BT + NL + (codeContent || '').trim() + NL + BT + BT + BT + NL + NL;
            }
            case 'blockquote':
                return content.trim().split(NL).map(line => '> ' + line).join(NL) + NL + NL;
            case 'ul':
            case 'ol':
                return content;
            case 'li': {
                const parent = node.parentNode;
                const depth = getListDepth(node);
                const indent = '  '.repeat(depth);

                let liText = '';
                for (const child of node.childNodes) {
                    if (child.nodeType === MockNode.TEXT_NODE) {
                        liText += child.textContent;
                    } else if (child.nodeType === MockNode.ELEMENT_NODE) {
                        const childTag = child.tagName.toLowerCase();
                        if (childTag !== 'ul' && childTag !== 'ol') {
                            liText += processNode(child);
                        }
                    }
                }

                let nestedContent = '';
                for (const child of node.childNodes) {
                    if (child.nodeType === MockNode.ELEMENT_NODE) {
                        const childTag = child.tagName.toLowerCase();
                        if (childTag === 'ul' || childTag === 'ol') {
                            nestedContent += processNode(child);
                        }
                    }
                }

                if (parent && parent.tagName?.toLowerCase() === 'ol') {
                    const siblings = parent.children.filter(c => c.tagName.toLowerCase() === 'li');
                    const idx = siblings.indexOf(node) + 1;
                    return indent + idx + '. ' + liText.trim() + NL + nestedContent;
                }
                return indent + '- ' + liText.trim() + NL + nestedContent;
            }
            case 'a': {
                const href = node.getAttribute('href') || '';
                return '[' + content + '](' + href + ')';
            }
            case 'img': {
                const src = node.getAttribute('data-original-src') || node.getAttribute('src') || '';
                const alt = node.getAttribute('alt') || '';
                return '![' + alt + '](' + src + ')';
            }
            case 'hr': return NL + '---' + NL + NL;
            default:
                return content;
        }
    }

    for (const child of element.childNodes) {
        md += processNode(child);
    }

    return md.replace(/\n{3,}/g, '\n\n').trim();
}

// --- Tests ---

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
    try {
        fn();
        passed++;
        console.log(`  ✅ ${name}`);
    } catch (e: any) {
        failed++;
        console.log(`  ❌ ${name}: ${e.message}`);
    }
}

console.log('htmlToMarkdown tests:\n');

test('heading h1', () => {
    const root = el('div', el('h1', text('Hello')));
    assert.strictEqual(htmlToMarkdown(root), '# Hello');
});

test('heading h2', () => {
    const root = el('div', el('h2', text('World')));
    assert.strictEqual(htmlToMarkdown(root), '## World');
});

test('paragraph', () => {
    const root = el('div', el('p', text('Some text')));
    assert.strictEqual(htmlToMarkdown(root), 'Some text');
});

test('bold text', () => {
    const root = el('div', el('p', text('Hello '), el('strong', text('world'))));
    assert.strictEqual(htmlToMarkdown(root), 'Hello **world**');
});

test('italic text', () => {
    const root = el('div', el('p', text('Hello '), el('em', text('world'))));
    assert.strictEqual(htmlToMarkdown(root), 'Hello *world*');
});

test('inline code', () => {
    const root = el('div', el('p', text('Use '), el('code', text('npm install'))));
    assert.strictEqual(htmlToMarkdown(root), 'Use `npm install`');
});

test('code block', () => {
    const root = el('div', el('pre', el('code', text('const x = 1;'))));
    const result = htmlToMarkdown(root);
    assert.strictEqual(result, '```\nconst x = 1;\n```');
});

test('unordered list', () => {
    const root = el('div', el('ul', el('li', text('Item 1')), el('li', text('Item 2'))));
    assert.strictEqual(htmlToMarkdown(root), '- Item 1\n- Item 2');
});

test('ordered list', () => {
    const root = el('div', el('ol', el('li', text('First')), el('li', text('Second'))));
    assert.strictEqual(htmlToMarkdown(root), '1. First\n2. Second');
});

test('blockquote', () => {
    const root = el('div', el('blockquote', el('p', text('A quote'))));
    assert.strictEqual(htmlToMarkdown(root), '> A quote');
});

test('link', () => {
    const link = attr(el('a', text('VS Code')), 'href', 'https://code.visualstudio.com');
    const root = el('div', el('p', link));
    assert.strictEqual(htmlToMarkdown(root), '[VS Code](https://code.visualstudio.com)');
});

test('image with data-original-src', () => {
    const img = el('img');
    attr(img, 'src', 'vscode-resource://converted/path.png');
    attr(img, 'alt', 'Alt text');
    attr(img, 'data-original-src', './original/path.png');
    const root = el('div', el('p', img));
    assert.strictEqual(htmlToMarkdown(root), '![Alt text](./original/path.png)');
});

test('image without data-original-src', () => {
    const img = el('img');
    attr(img, 'src', 'https://example.com/img.png');
    attr(img, 'alt', 'Photo');
    const root = el('div', el('p', img));
    assert.strictEqual(htmlToMarkdown(root), '![Photo](https://example.com/img.png)');
});

test('horizontal rule', () => {
    const root = el('div', el('p', text('Before')), el('hr'), el('p', text('After')));
    assert.strictEqual(htmlToMarkdown(root), 'Before\n\n---\n\nAfter');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
