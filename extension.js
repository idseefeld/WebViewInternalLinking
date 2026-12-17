'use strict';

const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const { fileURLToPath } = require('node:url');

function parseLink(value) {
	if (typeof value !== 'string') throw new Error('Ungültiger Link.');
	let input = value;
	if (/^vscode:\/\/file:\/\//i.test(input)) {
		input = input.slice('vscode://'.length);
	} else if (/^vscode:\/\/file\//i.test(input)) {
		input = input.replace(/^vscode:\/\/file\//i, 'file:///');
	}
	let url;
	try {
		url = new URL(input);
	} catch {
		throw new Error('Ungültiger Datei-Link.');
	}
	if (url.protocol !== 'file:' || url.host || url.search) throw new Error('Nur lokale Datei-Links werden unterstützt.');

	let line = 1;
	let column = 1;
	if (url.hash) {
		const match = /^#L([1-9]\d*)$/i.exec(url.hash);
		if (!match) throw new Error('Ungültige Zeilenangabe im Link.');
		line = Number(match[1]);
		url.hash = '';
	} else {
		const match = /:(\d+)(?::(\d+))?$/.exec(url.pathname);
		if (match) {
			line = Number(match[1]);
			column = Number(match[2] || 1);
			url.pathname = url.pathname.slice(0, -match[0].length);
		}
	}
	if (!Number.isSafeInteger(line) || line < 1 || !Number.isSafeInteger(column) || column < 1) {
		throw new Error('Ungültige Zeilen- oder Spaltenangabe.');
	}
	return { file: fileURLToPath(url), line, column };
}

function isWithin(root, target) {
	const relative = path.relative(root, target);
	return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

async function openLink(link) {
	const { file, line, column } = parseLink(link);
	const folders = vscode.workspace.workspaceFolders || [];
	const localFolders = folders.filter((folder) => folder.uri.scheme === 'file');
	if (localFolders.length === 0) throw new Error('Bitte zuerst einen lokalen Workspace öffnen.');

	const realFile = await fs.realpath(file);
	const roots = await Promise.all(localFolders.map((folder) => fs.realpath(folder.uri.fsPath)));
	if (!roots.some((root) => isWithin(root, realFile))) {
		throw new Error('Die Datei liegt außerhalb der geöffneten Workspace-Ordner.');
	}

	const document = await vscode.workspace.openTextDocument(vscode.Uri.file(realFile));
	if (line > document.lineCount) throw new Error(`Zeile ${line} existiert in dieser Datei nicht.`);
	const position = new vscode.Position(line - 1, column - 1);
	const valid = document.validatePosition(position);
	if (!valid.isEqual(position)) throw new Error(`Spalte ${column} existiert in Zeile ${line} nicht.`);
	await vscode.window.showTextDocument(document, {
		viewColumn: vscode.ViewColumn.Beside,
		selection: new vscode.Range(position, position),
		preview: false,
	});
}

function createHtml(source) {
	const nonce = crypto.randomBytes(16).toString('base64');
	const encoded = Buffer.from(source, 'utf8').toString('base64');
	return `<!doctype html>
<html lang="de"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style nonce="${nonce}">
body { padding: 1rem; color: var(--vscode-editor-foreground); background: var(--vscode-editor-background); font-family: var(--vscode-font-family); }
table { border-collapse: collapse; width: 100%; }
th, td { border: 1px solid var(--vscode-panel-border); padding: .5rem; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
th { background: var(--vscode-editor-inactiveSelectionBackground); }
code { font-family: var(--vscode-editor-font-family); }
a { color: var(--vscode-textLink-foreground); }
</style></head><body><main id="content"></main>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const bytes = Uint8Array.from(atob('${encoded}'), c => c.charCodeAt(0));
const source = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'text/html');
const allowed = new Set(['H1', 'P', 'STRONG', 'CODE', 'DIV', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'A']);
function copy(node, parent) {
	if (node.nodeType === Node.TEXT_NODE) { parent.appendChild(document.createTextNode(node.textContent)); return; }
	if (node.nodeType !== Node.ELEMENT_NODE || !allowed.has(node.tagName)) return;
	const element = document.createElement(node.tagName.toLowerCase());
	if (node.tagName === 'TH' && /^[1-9][0-9]*$/.test(node.getAttribute('colspan') || '')) element.colSpan = Number(node.getAttribute('colspan'));
	if (node.tagName === 'A') {
		element.href = '#';
		element.addEventListener('click', event => {
			event.preventDefault();
			vscode.postMessage({ type: 'open', link: node.getAttribute('href') });
		});
	}
	parent.appendChild(element);
	for (const child of node.childNodes) copy(child, element);
}
for (const child of source.body.childNodes) copy(child, document.getElementById('content'));
</script></body></html>`;
}

function configureWebview(panel) {
	panel.webview.options = { enableScripts: true, localResourceRoots: [] };
	panel.webview.onDidReceiveMessage(async (message) => {
		if (!message || message.type !== 'open') return;
		try {
			await openLink(message.link);
		} catch (error) {
			void vscode.window.showErrorMessage(`Datei konnte nicht geöffnet werden: ${error.message}`);
		}
	});
}

function activate(context) {
	context.subscriptions.push(vscode.window.registerCustomEditorProvider(
		'contextTokenViewer.html',
		{
			resolveCustomTextEditor(document, panel) {
				configureWebview(panel);
				const update = () => { panel.webview.html = createHtml(document.getText()); };
				update();
				const subscription = vscode.workspace.onDidChangeTextDocument((event) => {
					if (event.document.uri.toString() === document.uri.toString()) update();
				});
				panel.onDidDispose(() => subscription.dispose());
			},
		},
		{ supportsMultipleEditorsPerDocument: true, webviewOptions: { enableFindWidget: true } },
	));

	context.subscriptions.push(vscode.commands.registerCommand('contextTokenViewer.open', async () => {
		try {
			const selected = await vscode.window.showOpenDialog({
				canSelectMany: false,
				filters: { 'HTML': ['html', 'htm'] },
				openLabel: 'Übersicht öffnen',
			});
			if (!selected || !selected[0]) return;
			const data = await vscode.workspace.fs.readFile(selected[0]);
			const panel = vscode.window.createWebviewPanel(
				'contextTokenViewer',
				'Context Token Viewer',
				vscode.ViewColumn.Active,
				{ enableScripts: true, localResourceRoots: [], enableFindWidget: true },
			);
			configureWebview(panel);
			panel.webview.html = createHtml(Buffer.from(data).toString('utf8'));
		} catch (error) {
			void vscode.window.showErrorMessage(`Übersicht konnte nicht geöffnet werden: ${error.message}`);
		}
	}));
}

module.exports = { activate, parseLink, isWithin, createHtml };
