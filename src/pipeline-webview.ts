import * as vscode from 'vscode';
import { loadGitlabPipeline } from './gitlab-config-loader';
import { normalizeGitlabPipelineConfig, type ParsedGitlabPipeline } from './gitlab-pipeline-parser';

const samplePipelineSource = {
	stages: ['build', 'test', 'deploy'],
	build_job: {
		stage: 'build',
		script: ['npm ci', 'npm run build'],
	},
	test_job: {
		stage: 'test',
		script: ['npm test'],
		needs: ['build_job'],
	},
	deploy_job: {
		stage: 'deploy',
		script: ['npm run deploy'],
		needs: ['test_job'],
	},
};

export interface PipelineWebviewMessage {
	type: 'update';
	pipelineData: ParsedGitlabPipeline | null;
	source: 'document' | 'sample';
	dependencyPaths?: string[];
	error?: string;
}

export function createPipelineWebviewHtml(
	webview: vscode.Webview,
	extensionUri: vscode.Uri,
	title: string
): string {
	const stylesUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'styles.css'));
	const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'script.js'));
	const nonce = Math.random().toString(36).slice(2);

	return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="UTF-8">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource}; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<link href="${stylesUri}" rel="stylesheet" />
	<title>${escapeHtml(title)}</title>
</head>
<body>
	<div class="preview-shell">
		<header class="preview-header">
			<div>
				<div class="preview-eyebrow">GitLab CI/CD</div>
				<h1 class="preview-title">${escapeHtml(title)}</h1>
			</div>
			<div id="status" class="status-pill" data-state="ready">Loading preview</div>
		</header>
		<div class="pipeline-wrapper">
			<svg id="pipeline-svg"></svg>
			<div class="pipeline-container"></div>
		</div>
	</div>
	<script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

export async function buildPipelineWebviewMessage(
	documentText: string,
	documentPath?: string
): Promise<PipelineWebviewMessage> {
	if (!documentText.trim()) {
		return {
			type: 'update',
			pipelineData: normalizeGitlabPipelineConfig(samplePipelineSource),
			source: 'sample',
		};
	}

	try {
		const loaded = await loadGitlabPipeline(documentText, documentPath);
		return {
			type: 'update',
			pipelineData: loaded.pipeline,
			dependencyPaths: loaded.dependencyPaths,
			source: 'document',
		};
	} catch (error) {
		return {
			type: 'update',
			pipelineData: null,
			source: 'document',
			error: error instanceof Error ? error.message : String(error),
		};
	}
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}
