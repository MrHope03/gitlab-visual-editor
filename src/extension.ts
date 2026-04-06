import * as vscode from 'vscode';
import { GitlabPipelinePreviewManager } from './pipeline-preview';

export function activate(context: vscode.ExtensionContext) {
	context.subscriptions.push(new GitlabPipelinePreviewManager(context));
}
