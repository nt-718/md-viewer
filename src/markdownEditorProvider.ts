import * as vscode from 'vscode';
import * as path from 'path';
import { marked } from 'marked';
import katex from 'katex';

// Register block and inline math extensions once at module load
marked.use({
    extensions: [
        {
            name: 'mathBlock',
            level: 'block',
            start(src: string) { return src.indexOf('$$'); },
            tokenizer(src: string) {
                const match = src.match(/^\$\$([\s\S]+?)\$\$/);
                if (match) {
                    return { type: 'mathBlock', raw: match[0], text: match[1].trim() };
                }
            },
            renderer(token: Record<string, unknown>) {
                const text = token['text'] as string;
                const html = katex.renderToString(text, { throwOnError: false, displayMode: true });
                const escaped = text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
                return `<div class="math-block" data-math="${escaped}" contenteditable="false">${html}</div>`;
            }
        },
        {
            name: 'mathInline',
            level: 'inline',
            start(src: string) { return src.indexOf('$'); },
            tokenizer(src: string) {
                const match = src.match(/^\$([^$\n]+?)\$/);
                if (match) {
                    return { type: 'mathInline', raw: match[0], text: match[1].trim() };
                }
            },
            renderer(token: Record<string, unknown>) {
                const text = token['text'] as string;
                const html = katex.renderToString(text, { throwOnError: false, displayMode: false });
                const escaped = text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
                return `<span class="math-inline" data-math="${escaped}" contenteditable="false">${html}</span>`;
            }
        },
        {
            name: 'toc',
            level: 'block',
            start(src: string) { return src.indexOf('[TOC]'); },
            tokenizer(src: string) {
                const match = src.match(/^\[TOC\]\n?/);
                if (match) {
                    return { type: 'toc', raw: match[0] };
                }
            },
            renderer() {
                return `<div class="toc" data-toc contenteditable="false"></div>\n`;
            }
        },
        {
            name: 'footnoteDefinition',
            level: 'block',
            start(src: string) { return src.indexOf('[^'); },
            tokenizer(src: string) {
                const match = src.match(/^\[\^([^\]\n]+)\]:\s*([^\n]+)/);
                if (match) {
                    return { type: 'footnoteDefinition', raw: match[0], id: match[1], text: match[2] };
                }
            },
            renderer(token: Record<string, unknown>) {
                const id = (token['id'] as string).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
                const text = token['text'] as string;
                return `<p class="footnote-def" data-footnote-id="${id}"><sup>${id}</sup> ${text}</p>\n`;
            }
        },
        {
            name: 'highlight',
            level: 'inline',
            start(src: string) { return src.indexOf('=='); },
            tokenizer(src: string) {
                const match = src.match(/^==([^=\n]+)==/);
                if (match) {
                    return { type: 'highlight', raw: match[0], text: match[1] };
                }
            },
            renderer(token: Record<string, unknown>) {
                return `<mark>${token['text'] as string}</mark>`;
            }
        },
        {
            name: 'footnoteRef',
            level: 'inline',
            start(src: string) { return src.indexOf('[^'); },
            tokenizer(src: string) {
                const match = src.match(/^\[\^([^\]\n]+)\]/);
                if (match) {
                    return { type: 'footnoteRef', raw: match[0], id: match[1] };
                }
            },
            renderer(token: Record<string, unknown>) {
                const id = (token['id'] as string).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
                return `<sup class="footnote-ref" data-footnote-id="${id}">[${id}]</sup>`;
            }
        }
    ]
});

export class MarkdownEditorProvider implements vscode.CustomTextEditorProvider {
    private static readonly viewType = 'mdViewer.markdownEditor';
    private isUpdatingFromWebview = false;

    constructor(private readonly context: vscode.ExtensionContext) { }

    public async resolveCustomTextEditor(
        document: vscode.TextDocument,
        webviewPanel: vscode.WebviewPanel,
        _token: vscode.CancellationToken
    ): Promise<void> {
        const documentDir = vscode.Uri.file(path.dirname(document.uri.fsPath));

        webviewPanel.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this.context.extensionUri, 'media'),
                documentDir,
                ...(vscode.workspace.workspaceFolders?.map(f => f.uri) || [])
            ]
        };

        webviewPanel.webview.html = this.getHtmlForWebview(webviewPanel.webview, document);

        webviewPanel.webview.onDidReceiveMessage(async (message) => {
            switch (message.type) {
                case 'update':
                    this.isUpdatingFromWebview = true;
                    try {
                        await this.updateDocument(document, message.content);
                    } finally {
                        this.isUpdatingFromWebview = false;
                    }
                    break;
                case 'switchEditorMode':
                    vscode.commands.executeCommand('vscode.openWith', document.uri, 'default', webviewPanel.viewColumn);
                    break;
                case 'copyMarkdown':
                    await vscode.env.clipboard.writeText(message.content);
                    break;
                case 'openLink':
                    this.handleOpenLink(document, message.href);
                    break;
            }
        });

        const changeDocumentSubscription = vscode.workspace.onDidChangeTextDocument((e) => {
            if (e.document.uri.toString() === document.uri.toString()) {
                if (e.contentChanges.length > 0 && !this.isUpdatingFromWebview) {
                    const newHtml = this.renderMarkdownWithImages(webviewPanel.webview, document);
                    webviewPanel.webview.postMessage({
                        type: 'externalUpdate',
                        html: newHtml,
                        markdown: document.getText()
                    });
                }
            }
        });

        webviewPanel.onDidDispose(() => {
            changeDocumentSubscription.dispose();
        });
    }

    private async updateDocument(document: vscode.TextDocument, content: string): Promise<void> {
        const edit = new vscode.WorkspaceEdit();
        edit.replace(
            document.uri,
            new vscode.Range(0, 0, document.lineCount, 0),
            content
        );
        await vscode.workspace.applyEdit(edit);
    }

    /**
     * Render markdown to HTML with local image paths converted to webview URIs.
     * Raw HTML blocks in markdown are escaped for defense-in-depth
     * (the CSP also blocks inline scripts and styles).
     */
    private renderMarkdownWithImages(webview: vscode.Webview, document: vscode.TextDocument): string {
        const documentDir = path.dirname(document.uri.fsPath);

        const renderer = new marked.Renderer();

        renderer.image = (href: string, title: string | null, text: string): string => {
            const resolvedSrc = this.resolveImageUri(webview, documentDir, href);
            const titleAttr = title ? ` title="${this.escapeHtml(title)}"` : '';
            return `<img src="${resolvedSrc}" alt="${this.escapeHtml(text)}" data-original-src="${this.escapeHtml(href)}"${titleAttr}>`;
        };

        renderer.link = (href: string, title: string | null, text: string): string => {
            const titleAttr = title ? ` title="${this.escapeHtml(title)}"` : '';
            return `<a href="${this.escapeHtml(href)}" data-original-href="${this.escapeHtml(href)}"${titleAttr}>${text}</a>`;
        }

        // Allow <details> and <summary> blocks; escape everything else
        renderer.html = (html: string): string => {
            const trimmed = html.trim();
            if (/^<\/?(?:details|summary)(?:\s[^>]*)?>/.test(trimmed)) {
                return html;
            }
            return this.escapeHtml(html);
        };

        // Render task list checkboxes as clickable (remove disabled)
        renderer.listitem = (text: string, task: boolean, checked: boolean): string => {
            if (task) {
                const checkedAttr = checked ? ' checked' : '';
                // marked includes <input disabled> in text:
                //   tight list → at start: "<input ...> text"
                //   loose list → inside first <p>: "<p><input ...> text</p>"
                const cleanText = text
                    .replace(/^<input[^>]*type="checkbox"[^>]*>\s*/i, '')
                    .replace(/^(<p>)<input[^>]*type="checkbox"[^>]*>\s*/i, '$1');
                return `<li class="task-list-item"><input type="checkbox"${checkedAttr} data-task contenteditable="false"> ${cleanText}</li>\n`;
            }
            return `<li>${text}</li>\n`;
        };

        try {
            const markdown = document.getText();
            return marked.parse(markdown, { renderer }) as string;
        } catch (e) {
            console.error('Error rendering markdown:', e);
            return `<div class="error">Error rendering markdown. Please check the content.</div>`;
        }
    }

    /**
     * Resolve an image path to a webview-compatible URI.
     * - HTTP/HTTPS URLs are passed through as-is
     * - Data URIs are passed through as-is
     * - Relative paths are resolved from the document directory
     * - Absolute paths are converted directly
     */
    private resolveImageUri(webview: vscode.Webview, documentDir: string, imagePath: string): string {
        if (/^https?:\/\//i.test(imagePath)) {
            return imagePath;
        }

        if (imagePath.startsWith('data:')) {
            return imagePath;
        }

        let absolutePath: string;
        if (path.isAbsolute(imagePath)) {
            absolutePath = imagePath;
        } else {
            absolutePath = path.resolve(documentDir, imagePath);
        }

        const fileUri = vscode.Uri.file(absolutePath);
        return webview.asWebviewUri(fileUri).toString();
    }

    /** Escape HTML special characters to prevent injection. */
    private escapeHtml(text: string): string {
        return text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    private getHtmlForWebview(webview: vscode.Webview, document: vscode.TextDocument): string {
        const renderedHtml = this.renderMarkdownWithImages(webview, document);

        const styleUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this.context.extensionUri, 'media', 'editor.css')
        );
        const katexStyleUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this.context.extensionUri, 'media', 'katex.min.css')
        );
        const scriptUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this.context.extensionUri, 'media', 'editor.js')
        );

        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource}; script-src ${webview.cspSource}; img-src ${webview.cspSource} https:;">
    <title>Markdown Editor</title>
    <link rel="stylesheet" href="${styleUri}">
    <link rel="stylesheet" href="${katexStyleUri}">
</head>
<body>
    <div id="editor" contenteditable="true">${renderedHtml}</div>
    <script src="${scriptUri}"></script>
</body>
</html>`;
    }
    private async handleOpenLink(document: vscode.TextDocument, href: string): Promise<void> {
        if (/^https?:\/\//i.test(href)) {
            vscode.env.openExternal(vscode.Uri.parse(href));
            return;
        }

        const documentDir = path.dirname(document.uri.fsPath);
        let absolutePath: string;
        if (path.isAbsolute(href)) {
            absolutePath = href;
        } else {
            absolutePath = path.resolve(documentDir, href);
        }

        const fileUri = vscode.Uri.file(absolutePath);
        try {
            const doc = await vscode.workspace.openTextDocument(fileUri);
            await vscode.window.showTextDocument(doc);
        } catch (e) {
            vscode.window.showErrorMessage(`Could not open file: ${absolutePath}`);
        }
    }
}
