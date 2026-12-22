import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { keepsExtension, launcher, slimAppFolder, slimManifest, slimStart, unloaded } from './slim-app';

const app = mkdtempSync(join(tmpdir(), 'slim-app-test-'));
afterAll(() => rmSync(app, { recursive: true }));

function write(path: string, value: unknown) {
	mkdirSync(dirname(join(app, path)), { recursive: true });
	writeFileSync(join(app, path), JSON.stringify(value));
}

// A link at `at` to the package `name` in its .pnpm entry, as port/tools/package/app-files.ts makes them.
function link(at: string, name: string) {
	const target = join(app, `node_modules/.pnpm/${name.replace('/', '+')}@1.0.0/node_modules/${name}`);
	mkdirSync(target, { recursive: true });
	mkdirSync(dirname(join(app, at)), { recursive: true });
	symlinkSync(relative(dirname(join(app, at)), target), join(app, at));
}

test('keeps every package a kept extension or the host reaches and removes the others', async () => {
	write('product.json', { nameShort: 'RSCode', updateUrl: 'https://example.com', version: '1.0.0' });
	for (const name of ['git', 'git-base', 'markdown-language-features', 'emmet']) {
		write(`extensions/${name}/package.json`, { name, main: './out/main' });
	}
	write('extensions/rust/package.json', { name: 'rust' });
	link('node_modules/@vscode/spdlog', '@vscode/spdlog');
	link('extensions/git/node_modules/which', 'which');
	link('node_modules/.pnpm/which@1.0.0/node_modules/isexe', 'isexe');
	link('extensions/markdown-language-features/server/node_modules/markdown-it', 'markdown-it');
	link('extensions/emmet/node_modules/@emmetio/css-parser', '@emmetio/css-parser');
	link('extensions/node_modules/typescript', 'typescript');
	link('node_modules/.pnpm/isexe@1.0.0/node_modules/which', 'which');
	for (const file of ['index.js', 'index.js.map', 'index.d.ts']) {
		write(`node_modules/.pnpm/which@1.0.0/node_modules/which/${file}`, '');
	}

	await slimAppFolder(app);

	expect(readdirSync(join(app, 'extensions')).sort()).toEqual(['git', 'git-base', 'markdown-language-features', 'rscode-slim', 'rust']);
	expect(readdirSync(join(app, 'node_modules/.pnpm')).sort()).toEqual(['@vscode+spdlog@1.0.0', 'isexe@1.0.0', 'markdown-it@1.0.0', 'which@1.0.0']);
	expect(readdirSync(join(app, 'extensions/git/node_modules/which'))).toEqual(['index.js']);
	const product = JSON.parse(readFileSync(join(app, 'product.json'), 'utf8'));
	expect(product).toMatchObject({ nameShort: 'RSCode Slim', dataFolderName: '.rscode-slim', version: '1.0.0' });
	expect(product.updateUrl).toBeUndefined();
});

test('keeps grammars and the default themes, and code only by name', () => {
	expect(keepsExtension('rust', { contributes: {} })).toBe(true);
	expect(keepsExtension('theme-defaults', { contributes: { themes: [{}] } })).toBe(true);
	expect(keepsExtension('theme-red', { contributes: { themes: [{}] } })).toBe(false);
	expect(keepsExtension('git', { main: './out/main' })).toBe(true);
	expect(keepsExtension('language-pack-vi', {})).toBe(false);
	expect(keepsExtension('typescript-language-features', { main: './out/extension' })).toBe(false);
});

test('the package files nothing loads go, and licenses and what the app reads stay', () => {
	const codicons = '@vscode+codicons@1/node_modules/@vscode/codicons';
	const gone = ['a@1/node_modules/a/src/index.ts', 'a@1/node_modules/a/README.md', `${codicons}/dist/icons/add.svg`, 'highlight.js@1/node_modules/highlight.js/es/core.js'];
	const kept = ['a@1/node_modules/a/src/index.js', 'a@1/node_modules/a/LICENSE.md', 'a@1/node_modules/a/build/Release/a.node', `${codicons}/src/icons/add.svg`, `${codicons}/src/template/mapping.json`, 'highlight.js@1/node_modules/highlight.js/lib/core.js'];
	expect([...gone, ...kept].filter(unloaded)).toEqual(gone);
});

test('the launcher keeps the app out of the ~/.rscode folder of the full one, and a given folder wins', () => {
	const bin = join(app, 'MacOS');
	mkdirSync(bin);
	writeFileSync(join(bin, 'rscode'), launcher, { mode: 0o755 });
	writeFileSync(join(bin, 'rscode-slim'), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
	const run = (args: string[], env = {}) => Bun.spawnSync([join(bin, 'rscode'), ...args], { env: { HOME: '/home/a b', PATH: process.env.PATH!, ...env } }).stdout.toString().trim().split('\n');
	expect(run(['my folder'])).toEqual(['--user-data-dir', '/home/a b/.rscode-slim', 'my folder']);
	expect(run(['cli.js', '--list-extensions'], { ELECTRON_RUN_AS_NODE: '1' })).toEqual(['cli.js', '--user-data-dir', '/home/a b/.rscode-slim', '--list-extensions']);
	expect(run(['--user-data-dir', '/other', 'x'])).toEqual(['--user-data-dir', '/other', 'x']);
});

// Runs the slim extension's code against a window with `tabs` and a Claude Code extension that may come later.
async function start(tabs: unknown[], claudeInstalled: boolean) {
	const commands: string[] = [];
	const handlers = new Map<string, () => Promise<void>>();
	let installed = claudeInstalled;
	let changed = async () => {};
	const vscode = {
		commands: {
			executeCommand: async (command: string) => void commands.push(command),
			registerCommand: (id: string, handler: () => Promise<void>) => void handlers.set(id, handler),
		},
		extensions: {
			getExtension: () => installed ? { activate: async () => {} } : undefined,
			onDidChange: (listener: () => Promise<void>) => { changed = listener; return { dispose: () => { changed = async () => {}; } }; },
		},
		window: { tabGroups: { all: [{ tabs }] } },
		workspace: { workspaceFolders: [{}] },
	};
	const module = { exports: {} as { activate(context: unknown): Promise<void> } };
	new Function('require', 'exports', slimStart)(() => vscode, module.exports);
	await module.exports.activate({ subscriptions: [] });
	return { commands, handlers, install: async () => { installed = true; await changed(); await changed(); } };
}

const openClaude = 'claude-vscode.primaryEditor.open';

test('Claude opens in an empty window, not over restored tabs, and once when it is installed later', async () => {
	expect((await start([], true)).commands).toContain(openClaude);
	expect((await start([{}], true)).commands).not.toContain(openClaude);
	const later = await start([], false);
	expect(later.commands).not.toContain(openClaude);
	await later.install();
	expect(later.commands.filter(command => command === openClaude)).toHaveLength(1);
});

test('every title bar button and gear entry has a handler, and a press opens its view', async () => {
	const { commands, handlers } = await start([{}], true);
	const { menus } = slimManifest.contributes;
	const buttons = [...menus.titleBar, ...menus['slim.manage']].flatMap(item => 'command' in item ? [item.command] : []);
	expect([...handlers.keys()].sort()).toEqual(buttons.sort());
	await handlers.get('slim.show.scm')!();
	expect(commands.at(-1)).toBe('workbench.view.scm');
	await handlers.get('slim.hide.scm')!();
	expect(commands.at(-1)).toBe('workbench.action.closeSidebar');
});

test('Git is off by default, and its button shows only with it on', () => {
	const { configurationDefaults, menus } = slimManifest.contributes;
	expect(configurationDefaults['git.enabled']).toBe(false);
	const gated = menus.titleBar.filter(item => item.when?.startsWith('config.git.enabled && '));
	expect(gated.map(item => item.command)).toEqual(['slim.show.scm']);
});
