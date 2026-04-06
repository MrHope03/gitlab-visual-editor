import * as vscode from 'vscode';
import { buildPipelineWebviewMessage, createPipelineWebviewHtml } from './pipeline-webview';

export class GitlabPipelinePreviewManager implements vscode.Disposable {
	private readonly panels = new Map<string, vscode.WebviewPanel>();
	private readonly panelDependencies = new Map<string, Set<string>>();
	private readonly dependencyParents = new Map<string, Set<string>>();
	private readonly disposables: vscode.Disposable[] = [];

	constructor(private readonly context: vscode.ExtensionContext) {
		this.disposables.push(
			vscode.commands.registerCommand('gitlab-viz.togglePreviewToSide', () => this.togglePreviewForActiveEditor()),
			vscode.workspace.onDidChangeTextDocument(event => void this.handleDocumentChange(event.document)),
			vscode.workspace.onDidCloseTextDocument(document => this.disposePanel(document.uri.toString()))
		);
	}

	public dispose(): void {
		for (const disposable of this.disposables) {
			disposable.dispose();
		}

		for (const panel of this.panels.values()) {
			panel.dispose();
		}

		this.panels.clear();
		this.panelDependencies.clear();
		this.dependencyParents.clear();
	}

	private async togglePreviewForActiveEditor(): Promise<void> {
		const editor = vscode.window.activeTextEditor;
		if (!editor || !isYamlDocument(editor.document)) {
			void vscode.window.showInformationMessage('Open a GitLab CI YAML file to toggle the diagram preview.');
			return;
		}

		const key = editor.document.uri.toString();
		const existingPanel = this.panels.get(key);
		if (existingPanel) {
			existingPanel.dispose();
			return;
		}

		const panel = vscode.window.createWebviewPanel(
			'gitlab-viz.preview',
			`Pipeline Preview: ${editor.document.fileName.split(/[\\/]/).pop() ?? 'GitLab CI'}`,
			{ viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
			{
				enableScripts: true,
				retainContextWhenHidden: true,
			}
		);

		panel.webview.html = createPipelineWebviewHtml(panel.webview, this.context.extensionUri, 'Pipeline Preview');
		this.panels.set(key, panel);
		void this.updatePreview(editor.document);

		panel.onDidDispose(() => {
			this.panels.delete(key);
		});
	}

	private async updatePreview(document: vscode.TextDocument): Promise<void> {
		const key = document.uri.toString();
		const panel = this.panels.get(key);
		if (!panel) {
			return;
		}

		panel.title = `Pipeline Preview: ${document.fileName.split(/[\\/]/).pop() ?? 'GitLab CI'}`;
		const message = await buildPipelineWebviewMessage(document.getText(), document.uri.fsPath);
		this.updateDependencyIndex(key, message.dependencyPaths ?? [document.uri.fsPath]);
		void panel.webview.postMessage(message);
	}

	private async handleDocumentChange(document: vscode.TextDocument): Promise<void> {
		await this.updatePreview(document);

		const changedPath = document.uri.fsPath;
		const parentKeys = this.dependencyParents.get(changedPath);
		if (!parentKeys) {
			return;
		}

		for (const parentKey of parentKeys) {
			if (parentKey === document.uri.toString()) {
				continue;
			}

			const parentDocument = await this.findOpenDocument(parentKey);
			if (parentDocument) {
				await this.updatePreview(parentDocument);
			}
		}
	}

	private updateDependencyIndex(panelKey: string, dependencyPaths: string[]): void {
		const nextDependencies = new Set(dependencyPaths);
		const previousDependencies = this.panelDependencies.get(panelKey) ?? new Set<string>();

		for (const dependencyPath of previousDependencies) {
			if (nextDependencies.has(dependencyPath)) {
				continue;
			}

			const parents = this.dependencyParents.get(dependencyPath);
			parents?.delete(panelKey);
			if (parents && parents.size === 0) {
				this.dependencyParents.delete(dependencyPath);
			}
		}

		for (const dependencyPath of nextDependencies) {
			let parents = this.dependencyParents.get(dependencyPath);
			if (!parents) {
				parents = new Set<string>();
				this.dependencyParents.set(dependencyPath, parents);
			}

			parents.add(panelKey);
		}

		this.panelDependencies.set(panelKey, nextDependencies);
	}

	private async findOpenDocument(panelKey: string): Promise<vscode.TextDocument | undefined> {
		const targetUri = vscode.Uri.parse(panelKey);
		return (
			vscode.workspace.textDocuments.find(document => document.uri.toString() === targetUri.toString()) ??
			vscode.workspace.openTextDocument(targetUri)
		);
	}

	private disposePanel(key: string): void {
		const panel = this.panels.get(key);
		if (panel) {
			panel.dispose();
		}

		const dependencies = this.panelDependencies.get(key);
		if (dependencies) {
			for (const dependencyPath of dependencies) {
				const parents = this.dependencyParents.get(dependencyPath);
				parents?.delete(key);
				if (parents && parents.size === 0) {
					this.dependencyParents.delete(dependencyPath);
				}
			}
		}

		this.panelDependencies.delete(key);
	}
}

function isYamlDocument(document: vscode.TextDocument): boolean {
	const fileName = document.fileName.toLowerCase();
	return document.languageId === 'yaml' || fileName.endsWith('.yml') || fileName.endsWith('.yaml');
}
