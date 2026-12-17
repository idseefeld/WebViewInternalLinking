'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');

const originalLoad = Module._load;
let command;
let messageHandler;
let shown;
let selected;
let folders = [];
let errors = [];
let editorProvider;
let documentChange;
const vscode = {
	commands: { registerCommand: (_id, fn) => { command = fn; return { dispose() {} }; } },
	workspace: {
		get workspaceFolders() { return folders; },
		fs: { readFile: (uri) => fs.readFile(uri.fsPath) },
		onDidChangeTextDocument: (handler) => {
			documentChange = handler;
			return { dispose() { documentChange = undefined; } };
		},
		openTextDocument: async (uri) => ({
			uri,
			lineCount: 3,
			validatePosition: (pos) => pos,
		}),
	},
	window: {
		registerCustomEditorProvider: (_id, provider) => {
			editorProvider = provider;
			return { dispose() {} };
		},
		showOpenDialog: async () => selected,
		createWebviewPanel: () => ({ webview: { onDidReceiveMessage: (fn) => { messageHandler = fn; } } }),
		showTextDocument: async (doc, options) => { shown = { doc, options }; },
		showErrorMessage: async (message) => { errors.push(message); },
	},
	Uri: { file: (file) => ({ fsPath: file, scheme: 'file' }) },
	Position: class Position {
		constructor(line, character) { this.line = line; this.character = character; }
		isEqual(other) { return this.line === other.line && this.character === other.character; }
	},
	Range: class Range { constructor(start, end) { this.start = start; this.end = end; } },
	ViewColumn: { Active: 1, Beside: -2 },
};
Module._load = function (request, ...args) {
	if (request === 'vscode') return vscode;
	return originalLoad.call(this, request, ...args);
};
const { activate, parseLink, isWithin, createHtml } = require('../extension.js');
Module._load = originalLoad;

test('parses file and VS Code links with a line and optional column', () => {
	if (process.platform !== 'win32') return;
	for (const url of [
		'file:///Z:/source/file.ts#L18',
		'vscode://file/Z:/source/file.ts:18:1',
		'vscode://file:///Z:/source/file.ts#L18',
		'vscode://file:///Z:/source/file.ts:18:1',
	]) {
		assert.deepEqual(parseLink(url), { file: 'Z:\\source\\file.ts', line: 18, column: 1 });
	}
	assert.equal(parseLink('file:///Z:/source/a%20b.ts#L2').file, 'Z:\\source\\a b.ts');
});

test('rejects unsupported URLs and invalid positions', () => {
	for (const url of ['https://example.com/a', 'file://server/a', 'file:///a#other', 'file:///a:0:1', 'file:///a#L0']) {
		assert.throws(() => parseLink(url));
	}
	assert.throws(() => parseLink(null));
});

test('only accepts descendants of the workspace', () => {
	const root = path.resolve('workspace');
	assert.equal(isWithin(root, path.join(root, 'src', 'file.ts')), true);
	assert.equal(isWithin(root, root), false);
	assert.equal(isWithin(root, path.resolve('workspace-other', 'file.ts')), false);
});

test('webview isolates the input behind a restrictive CSP', () => {
	const html = createHtml('</script><script>unexpected()</script>');
	assert.match(html, /default-src 'none'/);
	assert.doesNotMatch(html, /unexpected\(\)/);
	assert.match(html, /new DOMParser/);
});

test('command opens a clicked workspace file and rejects paths outside it', async (t) => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'context-token-test-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const workspace = path.join(root, 'workspace');
	await fs.mkdir(workspace);
	const inside = path.join(workspace, 'source.ts');
	const outside = path.join(root, 'outside.ts');
	const inventory = path.join(root, 'inventory.html');
	await Promise.all([fs.writeFile(inside, 'a\nb\nc'), fs.writeFile(outside, 'x'), fs.writeFile(inventory, '<p>Table</p>')]);
	folders = [{ uri: vscode.Uri.file(workspace) }];
	selected = [vscode.Uri.file(inventory)];
	errors = [];
	activate({ subscriptions: [] });
	await command();
	const { pathToFileURL } = require('node:url');
	await messageHandler({ type: 'open', link: `${pathToFileURL(inside)}#L2` });
	assert.equal(shown.doc.uri.fsPath, await fs.realpath(inside));
	assert.equal(shown.options.selection.start.line, 1);
	await messageHandler({ type: 'open', link: `${pathToFileURL(outside)}#L1` });
	assert.match(errors.at(-1), /außerhalb/);
});

test('custom editor displays document changes and cleans up on disposal', () => {
	activate({ subscriptions: [] });
	assert.ok(editorProvider);
	let text = '<p>first</p>';
	const document = { uri: { toString: () => 'file:///inventory.html' }, getText: () => text };
	let dispose;
	const panel = {
		webview: { onDidReceiveMessage() {}, html: '', options: {} },
		onDidDispose(handler) { dispose = handler; },
	};
	editorProvider.resolveCustomTextEditor(document, panel);
	assert.equal(panel.webview.options.enableScripts, true);
	assert.ok(panel.webview.html.includes(Buffer.from(text).toString('base64')));
	const original = panel.webview.html;
	documentChange({ document: { uri: { toString: () => 'file:///other.html' } } });
	assert.equal(panel.webview.html, original);
	text = '<p>updated</p>';
	documentChange({ document });
	assert.ok(panel.webview.html.includes(Buffer.from(text).toString('base64')));
	dispose();
	assert.equal(documentChange, undefined);
});
