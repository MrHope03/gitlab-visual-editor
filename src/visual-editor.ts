import * as vscode from "vscode";

// Gitlab Pipeline Editor Provider
export class GitlabPipelineEditorProvider implements vscode.CustomTextEditorProvider
{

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
			webviewPanel.webview.postMessage({
				type: 'update',
				text: document.getText(),
			});
		}

		// Add listener to the document to update the webview wrt changes
		const changeDocumentSubscription = vscode.workspace.onDidChangeTextDocument(e => {
			if (e.document.uri.toString() === document.uri.toString()) {
				updateWebview();
			}
		});

		// Dispose listener when the editor is closed
		webviewPanel.onDidDispose(() => {
			changeDocumentSubscription.dispose();
		});

		updateWebview();
	}

	private getHtmlForWebview(webview: vscode.Webview): string {
		// Local path to script and css for the webview
		

		// Use a nonce to whitelist which scripts can be run
		const nonce = Math.random().toString(36).substring(2, 15);

		return /* html */`
			<!DOCTYPE html>
			<html lang="en">
			<head>
				<meta charset="UTF-8">

				<!--
				Use a content security policy to only allow loading images from https or from our extension directory,
				and only allow scripts that have a specific nonce.
				-->
				<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource}; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">

				<meta name="viewport" content="width=device-width, initial-scale=1.0">

				<title>Visual Editor</title>
			</head>
			<body>
				
				<script nonce="${nonce}"></script>
			</body>
			</html>`;
	}



}
