import * as vscode from 'vscode';
import { GitlabPipelineEditorProvider } from './visual-editor';

export function activate(context: vscode.ExtensionContext) {
	// Activate the GitlabPipelineEditor
	context.subscriptions.push(GitlabPipelineEditorProvider.register(context));
}