import * as vscode from "vscode";
import yaml from "js-yaml";

// Gitlab Pipeline Editor Provider
export class GitlabPipelineEditorProvider implements vscode.CustomTextEditorProvider {

	private static readonly viewType = 'gitlab-viz.visualeditor';

	constructor(
		private readonly context: vscode.ExtensionContext
	) { }

	// Registers the provider to the extension during activation 
	public static register(context: vscode.ExtensionContext): vscode.Disposable {
		const provider = new GitlabPipelineEditorProvider(context);
		const providerRegistration = vscode.window.registerCustomEditorProvider(
			GitlabPipelineEditorProvider.viewType,
			provider
		);
		return providerRegistration;
	}

	// Invokes the editor when the extension is triggered
	public async resolveCustomTextEditor(
		document: vscode.TextDocument,
		webviewPanel: vscode.WebviewPanel,
		_token: vscode.CancellationToken
	): Promise<void> {

		// Setup initial content for the webview
		webviewPanel.webview.options = {
			enableScripts: true,
		};
		webviewPanel.webview.html = this.getHtmlForWebview(webviewPanel.webview);

		function updateWebview() {
			const parsedYaml = yaml.load(document.getText());
			webviewPanel.webview.postMessage({
				type: 'update',
				pipelineData: parsedYaml,
			});
		}

		// Listener to update the webview when the document changes
		const changeDocumentSubscription = vscode.workspace.onDidChangeTextDocument(e => {
			if (e.document.uri.toString() === document.uri.toString()) {
				updateWebview();
			}
		});

		// Make sure we get rid of the listener when our editor is closed.
		webviewPanel.onDidDispose(() => {
			changeDocumentSubscription.dispose();
		});

		updateWebview();
	}

	private getHtmlForWebview(webview: vscode.Webview): string {
		// Local path to script and css for the webview
		const stylesUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'styles.css'));
		const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'script.js'));

		// Use a nonce to whitelist which scripts can be run
		const nonce = Math.random().toString(36).substring(2, 15);

		return /* html */`
			<!DOCTYPE html>
			<html lang="en">
			<head>
				<meta charset="UTF-8">
				<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource}; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
				<meta name="viewport" content="width=device-width, initial-scale=1.0">
				<link href="${stylesUri}" rel="stylesheet" />
				<title>Visual Editor</title>
			</head>
			<body>
				<h2>Gitlab Visual Editor</h2>
				<div class="pipeline-wrapper">
					<svg id="pipeline-svg"></svg>
					<div class="pipeline-container"></div>
				</div>
			<script nonce="${nonce}" src="${scriptUri}"> </script>
			</body>
			</html>`;
	}
}
