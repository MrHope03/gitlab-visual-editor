import * as assert from 'assert';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildPipelineWebviewMessage } from '../pipeline-webview';
import { normalizeGitlabPipelineConfig } from '../gitlab-pipeline-parser';

suite('Extension Test Suite', () => {
	test('Empty YAML falls back to sample preview data', async () => {
		const message = await buildPipelineWebviewMessage('');

		assert.strictEqual(message.type, 'update');
		assert.strictEqual(message.source, 'sample');
		assert.ok(message.pipelineData, 'Sample preview data should be present');
	});

	test('Preview parser keeps GitLab top-level metadata separate from jobs', async () => {
		const yamlContent = `
variables:
  NODE_ENV: test

workflow:
  rules:
    - if: '$CI_COMMIT_BRANCH'

build_job:
  stage: build
  script:
    - npm run build
`;

		const message = await buildPipelineWebviewMessage(yamlContent);

		assert.strictEqual(message.source, 'document');
		assert.ok(message.pipelineData && typeof message.pipelineData === 'object');

		const parsed = message.pipelineData;
		assert.ok(parsed?.metadata.variables, 'Top-level variables should remain available');
		assert.ok(parsed?.metadata.workflow, 'Top-level workflow should remain available');
		assert.strictEqual(parsed?.jobs[0]?.name, 'build_job');
	});

	test('Invalid YAML produces an error message for the preview', async () => {
		const message = await buildPipelineWebviewMessage('stages: [build');

		assert.strictEqual(message.source, 'document');
		assert.strictEqual(message.pipelineData, null);
		assert.ok(message.error, 'Invalid YAML should surface a parse error');
	});

	test('Parser applies default values and extends before rendering jobs', () => {
		const parsed = normalizeGitlabPipelineConfig({
			default: {
				image: 'node:20',
				before_script: ['npm ci'],
			},
			'.base': {
				stage: 'build',
				script: ['npm run build'],
				tags: ['docker'],
			},
			build_job: {
				extends: '.base',
			},
		});

		assert.strictEqual(parsed.jobs.length, 1);
		assert.strictEqual(parsed.jobs[0]?.name, 'build_job');
		assert.strictEqual(parsed.jobs[0]?.image, 'node:20');
		assert.deepStrictEqual(parsed.jobs[0]?.before_script, ['npm ci']);
		assert.deepStrictEqual(parsed.jobs[0]?.script, ['npm run build']);
		assert.deepStrictEqual(parsed.jobs[0]?.tags, ['docker']);
	});

	test('Parser skips jobs when rules do not match and applies rule needs when they do', () => {
		const parsed = normalizeGitlabPipelineConfig({
			variables: {
				CI_COMMIT_BRANCH: 'main',
			},
			build_job: {
				stage: 'build',
				script: ['npm run build'],
			},
			test_job: {
				stage: 'test',
				script: ['npm test'],
				rules: [
					{
						if: '$CI_COMMIT_BRANCH == "main"',
						needs: [{ job: 'build_job', artifacts: true }],
					},
				],
			},
			deploy_job: {
				stage: 'deploy',
				script: ['npm run deploy'],
				rules: [],
			},
		});

		assert.strictEqual(parsed.jobs.some(job => job.name === 'deploy_job'), false);
		const testJob = parsed.jobs.find(job => job.name === 'test_job');
		assert.ok(testJob);
		assert.deepStrictEqual(testJob?.needs, [{ job: 'build_job', artifacts: true }]);
	});

	test('Parser respects workflow rules that disable the pipeline', () => {
		const parsed = normalizeGitlabPipelineConfig({
			workflow: {
				rules: [
					{ if: '$CI_COMMIT_BRANCH == "main"', when: 'never' },
				],
			},
			build_job: {
				script: ['npm run build'],
			},
		});

		assert.strictEqual(parsed.pipelineAllowed, false);
		assert.deepStrictEqual(parsed.jobs, []);
	});

	test('Preview loads local include files before parsing jobs', async () => {
		const fixtureDir = await mkdtemp(join(tmpdir(), 'gitlab-viz-'));
		const includePath = join(fixtureDir, 'shared.yml');
		const rootPath = join(fixtureDir, '.gitlab-ci.yml');

		await writeFile(includePath, `
.base:
  stage: build
  script:
    - npm run build

build_job:
  extends: .base
`);

		const message = await buildPipelineWebviewMessage(`
include:
  - local: ./shared.yml

variables:
  NODE_ENV: test
`, rootPath);

		assert.strictEqual(message.source, 'document');
		assert.ok(message.pipelineData);
		assert.strictEqual(message.pipelineData?.jobs[0]?.name, 'build_job');
		assert.deepStrictEqual(message.pipelineData?.jobs[0]?.script, ['npm run build']);
	});

	test('Preview respects include rules for local files', async () => {
		const fixtureDir = await mkdtemp(join(tmpdir(), 'gitlab-viz-'));
		const includePath = join(fixtureDir, 'deploy.yml');
		const rootPath = join(fixtureDir, '.gitlab-ci.yml');

		await writeFile(includePath, `
deploy_job:
  stage: deploy
  script:
    - npm run deploy
`);

		const message = await buildPipelineWebviewMessage(`
variables:
  CI_COMMIT_BRANCH: main

include:
  - local: ./deploy.yml
    rules:
      - if: '$CI_COMMIT_BRANCH == "main"'
`, rootPath);

		assert.ok(message.pipelineData?.jobs.some(job => job.name === 'deploy_job'));
	});

	test('Preview loads child pipelines from trigger include', async () => {
		const fixtureDir = await mkdtemp(join(tmpdir(), 'gitlab-viz-'));
		const childPath = join(fixtureDir, 'child.yml');
		const rootPath = join(fixtureDir, '.gitlab-ci.yml');

		await writeFile(childPath, `
child_test:
  stage: test
  script:
    - echo "child"
`);

		const message = await buildPipelineWebviewMessage(`
parent_job:
  stage: deploy
  trigger:
    include:
      - local: ./child.yml
`, rootPath);

		const parentJob = message.pipelineData?.jobs.find(job => job.name === 'parent_job');
		assert.ok(parentJob?.childPipeline);
		assert.strictEqual(parentJob?.childPipeline?.jobs[0]?.name, 'child_test');
	});

	test('Preview reports child pipeline files as dependencies', async () => {
		const fixtureDir = await mkdtemp(join(tmpdir(), 'gitlab-viz-'));
		const childPath = join(fixtureDir, 'child.yml');
		const rootPath = join(fixtureDir, '.gitlab-ci.yml');

		await writeFile(childPath, `
child_test:
  stage: test
  script:
    - echo "child"
`);

		const message = await buildPipelineWebviewMessage(`
parent_job:
  trigger:
    include:
      - local: ./child.yml
`, rootPath);

		assert.ok(message.dependencyPaths?.includes(rootPath));
		assert.ok(message.dependencyPaths?.includes(childPath));
	});
});
