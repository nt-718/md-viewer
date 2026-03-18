# Markdown Live Editor

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![VS Code](https://img.shields.io/badge/VS%20Code-1.85%2B-blue)](https://code.visualstudio.com/)

A **Notion-like WYSIWYG editor** for Markdown files in VS Code. Write Markdown with a rich, live preview — no split panes needed.

## Features

- **WYSIWYG Editing** — Edit Markdown files with a rich, live preview
- **Image Support** — Display local and URL images inline
- **Markdown Copy** — `Cmd+C` / `Ctrl+C` copies selected content as Markdown (not HTML)
- **Auto-Conversion Shortcuts**:
  - `# ` → Heading 1, `## ` → Heading 2, etc.
  - `- ` or `* ` → Bullet list
  - `1. ` → Numbered list
  - `> ` → Blockquote
  - ` ``` ` → Code block
- **Formatting Shortcuts**:
  - `Cmd+B` / `Ctrl+B` — Bold
  - `Cmd+I` / `Ctrl+I` — Italic
  - `Cmd+K` / `Ctrl+K` — Insert link
- **List Management**:
  - `Tab` / `Shift+Tab` — Indent / outdent list items
  - `Enter` on empty list item — Exit list
  - `Backspace` at start — Unwrap list item
- **Undo/Redo** — `Cmd+Z` / `Cmd+Shift+Z`
- **Mode Switching** — Press `Esc` to switch to the standard text editor

## Installation

### From Source

```bash
git clone https://github.com/ntea/md-viewer.git
cd md-viewer
npm install
npm run compile
```

Then press `F5` in VS Code to launch the Extension Development Host.

### From VSIX

```bash
code --install-extension md-viewer-x.x.x.vsix
```

## Usage

1. Open any `.md` file
2. The Markdown Live Editor opens automatically as the default editor
3. Start writing — Markdown syntax is auto-converted as you type
4. Press `Esc` to switch to the standard text editor

## Supported Markdown Elements

| Element | Syntax | Auto-Convert |
|---------|--------|:---:|
| Headings | `# ` to `###### ` | ✅ |
| Bold | `**text**` | — |
| Italic | `*text*` | — |
| Bullet List | `- ` or `* ` | ✅ |
| Numbered List | `1. ` | ✅ |
| Blockquote | `> ` | ✅ |
| Code Block | ` ``` ` | ✅ |
| Inline Code | `` `code` `` | — |
| Links | `[text](url)` | — |
| Images | `![alt](url)` | — |
| Tables | `\| col \|` | — |
| Horizontal Rule | `---` | — |

## Known Limitations

- Tables cannot be created via auto-conversion shortcuts (only rendered from existing Markdown)
- No drag-and-drop image insertion
- Raw HTML in Markdown is escaped for security

## Development

```bash
npm run watch    # Watch for TypeScript changes
npm run compile  # One-time compile
npm run lint     # Run ESLint
```

## License

[MIT](LICENSE)
