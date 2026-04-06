import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import yaml from 'js-yaml';
import {
	buildGitlabRuleContextFromConfig,
	includeRulesMatch,
	mergeGitlabConfigObjects,
	normalizeGitlabPipelineConfig,
	type ParsedGitlabPipeline,
} from './gitlab-pipeline-parser';

interface LoadedConfig {
	mergedConfig: Record<string, unknown>;
	pipeline: ParsedGitlabPipeline;
	dependencyPaths: string[];
}

export async function loadGitlabPipeline(documentText: string, documentPath?: string): Promise<LoadedConfig> {
	return loadGitlabPipelineInternal(documentText, documentPath, new Set<string>(), new Set<string>());
}

async function loadGitlabPipelineInternal(
	documentText: string,
	documentPath: string | undefined,
	visitedPipelinePaths: Set<string>,
	dependencyPaths: Set<string>
): Promise<LoadedConfig> {
	if (documentPath) {
		if (visitedPipelinePaths.has(documentPath)) {
			return {
				mergedConfig: {},
				pipeline: normalizeGitlabPipelineConfig({}),
				dependencyPaths: [...dependencyPaths],
			};
		}

		visitedPipelinePaths.add(documentPath);
		dependencyPaths.add(documentPath);
	}

	const parsed = parseYamlDocument(documentText);
	const mergedConfig = await expandIncludes(parsed, documentPath, new Set<string>(), dependencyPaths);
	const pipeline = normalizeGitlabPipelineConfig(mergedConfig);
	await attachChildPipelines(pipeline, mergedConfig, documentPath, visitedPipelinePaths, dependencyPaths);

	if (documentPath) {
		visitedPipelinePaths.delete(documentPath);
	}

	return {
		mergedConfig,
		pipeline,
		dependencyPaths: [...dependencyPaths],
	};
}

async function expandIncludes(
	config: unknown,
	documentPath: string | undefined,
	visitedPaths: Set<string>,
	dependencyPaths: Set<string>
): Promise<Record<string, unknown>> {
	const root = asConfigObject(config);
	const includeEntries = normalizeIncludeEntries(root.include);
	const includeContext = buildGitlabRuleContextFromConfig(root);
	let mergedIncludes: Record<string, unknown> = {};

	for (const entry of includeEntries) {
		if (!entry.local || !includeRulesMatch(entry.rules, includeContext)) {
			continue;
		}

		const includePath = resolveIncludePath(documentPath, entry.local);
		if (!includePath || visitedPaths.has(includePath)) {
			continue;
		}

		visitedPaths.add(includePath);
		dependencyPaths.add(includePath);
		const includeContent = await readFile(includePath, 'utf8');
		const parsedInclude = parseYamlDocument(includeContent);
		const expandedInclude = await expandIncludes(parsedInclude, includePath, visitedPaths, dependencyPaths);
		visitedPaths.delete(includePath);
		mergedIncludes = mergeGitlabConfigObjects(mergedIncludes, expandedInclude);
	}

	const currentWithoutInclude = { ...root };
	delete currentWithoutInclude.include;

	return mergeGitlabConfigObjects(mergedIncludes, currentWithoutInclude);
}

function normalizeIncludeEntries(value: unknown): Array<{ local?: string; rules?: unknown }> {
	return toArray(value).map(entry => {
		if (typeof entry === 'string') {
			return { local: entry };
		}

		if (isConfigObject(entry)) {
			return {
				local: typeof entry.local === 'string' ? entry.local : undefined,
				rules: entry.rules,
			};
		}

		return {};
	});
}

async function attachChildPipelines(
	pipeline: ParsedGitlabPipeline,
	config: Record<string, unknown>,
	documentPath: string | undefined,
	visitedPipelinePaths: Set<string>,
	dependencyPaths: Set<string>
): Promise<void> {
	for (const job of pipeline.jobs) {
		const sourceJob = asConfigObject(config[job.name]);
		const trigger = asConfigObject(sourceJob.trigger);
		const triggerIncludes = normalizeIncludeEntries(trigger.include);
		const includeContext = buildGitlabRuleContextFromConfig(config);

		for (const entry of triggerIncludes) {
			if (!entry.local || !includeRulesMatch(entry.rules, includeContext)) {
				continue;
			}

			const childPath = resolveIncludePath(documentPath, entry.local);
			if (!childPath) {
				continue;
			}

			dependencyPaths.add(childPath);
			const childContent = await readFile(childPath, 'utf8');
			job.childPipeline = (
				await loadGitlabPipelineInternal(childContent, childPath, visitedPipelinePaths, dependencyPaths)
			).pipeline;
			break;
		}
	}
}

function resolveIncludePath(documentPath: string | undefined, includePath: string): string | undefined {
	if (isAbsolute(includePath)) {
		return includePath;
	}

	if (!documentPath) {
		return undefined;
	}

	return resolve(dirname(documentPath), includePath);
}

function parseYamlDocument(documentText: string): unknown {
	return yaml.load(documentText);
}

function asConfigObject(value: unknown): Record<string, unknown> {
	return isConfigObject(value) ? value : {};
}

function toArray(value: unknown): unknown[] {
	if (Array.isArray(value)) {
		return value;
	}

	if (value === undefined || value === null) {
		return [];
	}

	return [value];
}

function isConfigObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
