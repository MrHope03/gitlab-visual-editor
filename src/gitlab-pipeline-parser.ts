export interface ParsedGitlabPipeline {
	stages: string[];
	metadata: PipelineMetadata;
	jobs: ParsedGitlabJob[];
	pipelineAllowed: boolean;
}

export interface PipelineMetadata {
	variables?: Record<string, unknown>;
	workflow?: Record<string, unknown>;
	default?: Record<string, unknown>;
	include?: unknown;
}

export interface ParsedGitlabJob {
	name: string;
	stage: string;
	script: unknown[];
	before_script: unknown[];
	after_script: unknown[];
	image?: string;
	services: string[];
	artifacts?: unknown;
	cache?: unknown;
	rules: Record<string, unknown>[];
	when?: string;
	environment?: unknown;
	coverage?: unknown;
	retry?: unknown;
	parallel?: unknown;
	timeout?: unknown;
	interruptible?: unknown;
	allow_failure?: unknown;
	tags: string[];
	needs: Array<string | Record<string, unknown>>;
	variables?: unknown;
	extends?: unknown;
	trigger?: unknown;
	release?: unknown;
	pages?: unknown;
	only?: unknown;
	except?: unknown;
	dependencies?: unknown;
	childPipeline?: ParsedGitlabPipeline;
}

const DEFAULT_STAGES = ['.pre', 'build', 'test', 'deploy', '.post'];
const ROOT_DEFAULT_JOB_KEYS = ['image', 'services', 'before_script', 'after_script', 'cache'];
const RESERVED_TOP_LEVEL_KEYS = new Set([
	'stages',
	'variables',
	'workflow',
	'default',
	'include',
	'spec',
	'image',
	'services',
	'before_script',
	'after_script',
	'cache',
	'pages',
]);

type ConfigObject = Record<string, unknown>;

export function normalizeGitlabPipelineConfig(config: unknown): ParsedGitlabPipeline {
	const root = isConfigObject(config) ? config : {};
	const metadata = extractMetadata(root);
	const context = buildRuleContext(metadata);
	const pipelineAllowed = evaluateWorkflow(metadata.workflow, context);
	const stages = normalizeStages(root.stages);
	const jobs = pipelineAllowed ? collectJobs(root, stages, metadata, context) : [];

	return {
		stages,
		metadata,
		jobs,
		pipelineAllowed,
	};
}

export function mergeGitlabConfigObjects(base: Record<string, unknown>, extra: Record<string, unknown>): Record<string, unknown> {
	return mergeConfigObjects(base, extra);
}

export function buildGitlabRuleContextFromConfig(config: unknown): Record<string, string> {
	const root = isConfigObject(config) ? config : {};
	return buildRuleContext(extractMetadata(root));
}

export function includeRulesMatch(rules: unknown, context: Record<string, string>): boolean {
	if (!Array.isArray(rules)) {
		return true;
	}

	if (rules.length === 0) {
		return false;
	}

	for (const rule of rules) {
		if (!isConfigObject(rule)) {
			continue;
		}

		if (rule.if === undefined || evaluateCondition(rule.if, context)) {
			return rule.when !== 'never';
		}
	}

	return false;
}

function collectJobs(
	root: ConfigObject,
	stages: string[],
	metadata: PipelineMetadata,
	context: Record<string, string>
): ParsedGitlabJob[] {
	const baseDefaults = buildDefaultJob(metadata.default, root);
	const resolved = new Map<string, ConfigObject>();
	const resolving = new Set<string>();
	const jobs: ParsedGitlabJob[] = [];

	for (const [name, value] of Object.entries(root)) {
		if (name.startsWith('.') || RESERVED_TOP_LEVEL_KEYS.has(name) || !isConfigObject(value)) {
			continue;
		}

		const job = resolveJob(name, root, baseDefaults, resolved, resolving);
		if (!looksLikeJob(job)) {
			continue;
		}

		const inheritedContext = {
			...context,
			...stringifyVariableMap(isConfigObject(job.variables) ? job.variables : undefined),
		};

		const ruleResult = evaluateJobRules(job, inheritedContext);
		if (!ruleResult.display) {
			continue;
		}

		const stage = typeof job.stage === 'string' ? job.stage : 'test';
		if (!stages.includes(stage)) {
			stages.push(stage);
		}

		const effectiveNeeds = ruleResult.needs ?? job.needs;
		const effectiveVariables = mergeConfigObjects(
			isConfigObject(job.variables) ? job.variables : undefined,
			ruleResult.variables
		);

		jobs.push({
			name,
			stage,
			script: toArray(job.script),
			before_script: toArray(job.before_script),
			after_script: toArray(job.after_script),
			image: resolveImage(job.image),
			services: toArray(job.services)
				.map(service => (typeof service === 'string' ? service : resolveServiceName(service)))
				.filter((service): service is string => Boolean(service)),
			artifacts: job.artifacts,
			cache: job.cache,
			rules: toObjectArray(job.rules),
			when: typeof ruleResult.when === 'string' ? ruleResult.when : asOptionalString(job.when),
			environment: job.environment,
			coverage: job.coverage,
			retry: job.retry,
			parallel: job.parallel,
			timeout: job.timeout,
			interruptible: job.interruptible,
			allow_failure: ruleResult.allowFailure ?? job.allow_failure,
			tags: toArray(job.tags).filter((tag): tag is string => typeof tag === 'string'),
			needs: normalizeNeeds(effectiveNeeds),
			variables: effectiveVariables,
			extends: job.extends,
			trigger: job.trigger,
			release: job.release,
			pages: job.pages,
			only: job.only,
			except: job.except,
			dependencies: job.dependencies,
		});
	}

	return jobs;
}

function resolveJob(
	name: string,
	root: ConfigObject,
	baseDefaults: ConfigObject,
	resolved: Map<string, ConfigObject>,
	resolving: Set<string>
): ConfigObject {
	const cached = resolved.get(name);
	if (cached) {
		return cached;
	}

	if (resolving.has(name)) {
		throw new Error(`Invalid GitLab CI config: circular extends dependency detected for "${name}"`);
	}

	const source = root[name];
	if (!isConfigObject(source)) {
		return {};
	}

	resolving.add(name);

	let merged = cloneConfigObject(baseDefaults);
	for (const parentName of toArray(source.extends).filter((entry): entry is string => typeof entry === 'string')) {
		const parent = root[parentName];
		if (!isConfigObject(parent)) {
			continue;
		}

		merged = mergeConfigObjects(merged, resolveJob(parentName, root, baseDefaults, resolved, resolving));
	}

	merged = mergeConfigObjects(merged, source);
	merged = applyInheritRules(merged, baseDefaults);

	resolving.delete(name);
	resolved.set(name, merged);
	return merged;
}

function applyInheritRules(job: ConfigObject, defaults: ConfigObject): ConfigObject {
	if (!isConfigObject(job.inherit)) {
		return job;
	}

	let next = cloneConfigObject(job);

	if (job.inherit.default === false) {
		for (const key of Object.keys(defaults)) {
			if (!(key in job)) {
				delete next[key];
			}
		}
	}

	if (job.inherit.variables === false) {
		delete next.variables;
	}

	return next;
}

function buildDefaultJob(defaultConfig: unknown, root: ConfigObject): ConfigObject {
	const defaults = isConfigObject(defaultConfig) ? cloneConfigObject(defaultConfig) : {};

	for (const key of ROOT_DEFAULT_JOB_KEYS) {
		const value = root[key];
		if (value !== undefined && defaults[key] === undefined) {
			defaults[key] = cloneUnknown(value);
		}
	}

	return defaults;
}

function normalizeStages(value: unknown): string[] {
	const configured = Array.isArray(value)
		? value.filter((stage): stage is string => typeof stage === 'string' && stage.length > 0)
		: [];

	if (configured.length === 0) {
		return [...DEFAULT_STAGES];
	}

	return ['.pre', ...configured.filter(stage => stage !== '.pre' && stage !== '.post'), '.post'];
}

function extractMetadata(root: ConfigObject): PipelineMetadata {
	return {
		variables: isConfigObject(root.variables) ? cloneConfigObject(root.variables) : undefined,
		workflow: isConfigObject(root.workflow) ? cloneConfigObject(root.workflow) : undefined,
		default: isConfigObject(root.default) ? cloneConfigObject(root.default) : undefined,
		include: cloneUnknown(root.include),
	};
}

function evaluateJobRules(
	job: ConfigObject,
	context: Record<string, string>
): { display: boolean; when?: unknown; allowFailure?: unknown; needs?: unknown; variables?: ConfigObject } {
	const rules = Array.isArray(job.rules) ? job.rules : undefined;
	if (rules) {
		if (rules.length === 0) {
			return { display: false };
		}

		for (const rule of rules) {
			if (!isConfigObject(rule)) {
				continue;
			}

			if (rule.if === undefined || evaluateCondition(rule.if, context)) {
				const when = rule.when ?? 'on_success';
				return {
					display: when !== 'never',
					when,
					allowFailure: rule.allow_failure,
					needs: rule.needs,
					variables: isConfigObject(rule.variables) ? rule.variables : undefined,
				};
			}
		}

		return { display: false };
	}

	if (!matchesOnly(job.only, context)) {
		return { display: false };
	}

	if (matchesExcept(job.except, context)) {
		return { display: false };
	}

	return { display: true };
}

function evaluateWorkflow(workflow: unknown, context: Record<string, string>): boolean {
	if (!isConfigObject(workflow)) {
		return true;
	}

	const rules = Array.isArray(workflow.rules) ? workflow.rules : [];
	if (rules.length === 0) {
		return true;
	}

	for (const rule of rules) {
		if (!isConfigObject(rule)) {
			continue;
		}

		if (rule.if === undefined || evaluateCondition(rule.if, context)) {
			return rule.when !== 'never';
		}
	}

	return false;
}

function buildRuleContext(metadata: PipelineMetadata): Record<string, string> {
	const variables = stringifyVariableMap(metadata.variables);
	return {
		...variables,
		CI_COMMIT_BRANCH: variables.CI_COMMIT_BRANCH ?? 'main',
		CI_COMMIT_REF_NAME: variables.CI_COMMIT_REF_NAME ?? variables.CI_COMMIT_BRANCH ?? 'main',
		CI_MERGE_REQUEST_TARGET_BRANCH_NAME: variables.CI_MERGE_REQUEST_TARGET_BRANCH_NAME ?? '',
		CI_COMMIT_MESSAGE: variables.CI_COMMIT_MESSAGE ?? '',
		CI_ENVIRONMENT_NAME: variables.CI_ENVIRONMENT_NAME ?? variables.env ?? variables.ENV ?? '',
		env: variables.env ?? variables.ENV ?? '',
	};
}

function stringifyVariableMap(value: unknown): Record<string, string> {
	if (!isConfigObject(value)) {
		return {};
	}

	const mapped: Record<string, string> = {};
	for (const [key, entry] of Object.entries(value)) {
		if (typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean') {
			mapped[key] = String(entry);
		}
	}

	return mapped;
}

function evaluateCondition(condition: unknown, context: Record<string, string>): boolean {
	if (typeof condition !== 'string') {
		return false;
	}

	const normalized = condition.trim();
	if (!normalized) {
		return false;
	}

	const orParts = splitExpression(normalized, '||');
	if (orParts.length > 1) {
		return orParts.some(part => evaluateCondition(part, context));
	}

	const andParts = splitExpression(normalized, '&&');
	if (andParts.length > 1) {
		return andParts.every(part => evaluateCondition(part, context));
	}

	const regexMatch = normalized.match(/^\$?([A-Za-z_][A-Za-z0-9_]*)\s*(=~|!~)\s*\/(.+)\/$/);
	if (regexMatch) {
		const [, variable, operator, pattern] = regexMatch;
		const actual = readContextValue(variable, context);
		const matched = new RegExp(pattern).test(actual);
		return operator === '=~' ? matched : !matched;
	}

	const nullMatch = normalized.match(/^\$?([A-Za-z_][A-Za-z0-9_]*)\s*(==|!=)\s*null$/);
	if (nullMatch) {
		const [, variable, operator] = nullMatch;
		const actual = readContextValue(variable, context);
		const isNullish = actual === '';
		return operator === '==' ? isNullish : !isNullish;
	}

	const quotedEquality = normalized.match(/^\$?([A-Za-z_][A-Za-z0-9_]*)\s*(==|!=)\s*["'](.+?)["']$/);
	if (quotedEquality) {
		const [, variable, operator, expected] = quotedEquality;
		const actual = readContextValue(variable, context);
		return operator === '==' ? actual === expected : actual !== expected;
	}

	const bareEquality = normalized.match(/^\$?([A-Za-z_][A-Za-z0-9_]*)\s*(==|!=)\s*([A-Za-z0-9_.-]+)$/);
	if (bareEquality) {
		const [, variable, operator, expected] = bareEquality;
		const actual = readContextValue(variable, context);
		return operator === '==' ? actual === expected : actual !== expected;
	}

	const truthyMatch = normalized.match(/^\$?([A-Za-z_][A-Za-z0-9_]*)$/);
	if (truthyMatch) {
		return readContextValue(truthyMatch[1], context) !== '';
	}

	return false;
}

function splitExpression(expression: string, operator: '||' | '&&'): string[] {
	const parts: string[] = [];
	let depth = 0;
	let current = '';

	for (let index = 0; index < expression.length; index += 1) {
		const char = expression[index];
		const next = expression[index + 1];

		if (char === '(') {
			depth += 1;
		} else if (char === ')') {
			depth = Math.max(0, depth - 1);
		}

		if (depth === 0 && char === operator[0] && next === operator[1]) {
			parts.push(current.trim());
			current = '';
			index += 1;
			continue;
		}

		current += char;
	}

	parts.push(current.trim());
	return parts.filter(Boolean);
}

function matchesOnly(only: unknown, context: Record<string, string>): boolean {
	if (!only) {
		return true;
	}

	return toArray(only).some(entry => matchesRef(entry, context));
}

function matchesExcept(except: unknown, context: Record<string, string>): boolean {
	if (!except) {
		return false;
	}

	return toArray(except).some(entry => matchesRef(entry, context));
}

function matchesRef(entry: unknown, context: Record<string, string>): boolean {
	if (typeof entry !== 'string') {
		return false;
	}

	if (entry === 'branches') {
		return Boolean(context.CI_COMMIT_BRANCH);
	}

	return entry === context.CI_COMMIT_BRANCH || entry === context.CI_COMMIT_REF_NAME;
}

function looksLikeJob(value: ConfigObject): boolean {
	return Boolean(
		value.script ||
		value.run ||
		value.stage ||
		value.needs ||
		value.trigger ||
		value.rules ||
		value.artifacts ||
		value.cache ||
		value.environment ||
		value.services ||
		value.image
	);
}

function normalizeNeeds(value: unknown): Array<string | Record<string, unknown>> {
	return toArray(value).reduce<Array<string | Record<string, unknown>>>((needs, entry) => {
		if (typeof entry === 'string') {
			needs.push(entry);
			return needs;
		}

		if (isConfigObject(entry)) {
			if (typeof entry.job === 'string') {
				needs.push({ ...entry, job: entry.job });
				return needs;
			}

			if (typeof entry.name === 'string') {
				needs.push({ ...entry, job: entry.name });
				return needs;
			}
		}

		return needs;
	}, []);
}

function readContextValue(variable: string, context: Record<string, string>): string {
	return context[variable] ?? '';
}

function resolveImage(value: unknown): string | undefined {
	if (typeof value === 'string') {
		return value;
	}

	if (isConfigObject(value) && typeof value.name === 'string') {
		return value.name;
	}

	return undefined;
}

function resolveServiceName(value: unknown): string | undefined {
	if (isConfigObject(value) && typeof value.name === 'string') {
		return value.name;
	}

	return undefined;
}

function toObjectArray(value: unknown): Record<string, unknown>[] {
	return toArray(value).filter(isConfigObject);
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

function mergeConfigObjects(base: ConfigObject | undefined, extra: ConfigObject | undefined): ConfigObject {
	const left = isConfigObject(base) ? base : {};
	const right = isConfigObject(extra) ? extra : {};
	const merged: ConfigObject = cloneConfigObject(left);

	for (const [key, value] of Object.entries(right)) {
		const current = merged[key];
		if (isConfigObject(current) && isConfigObject(value)) {
			merged[key] = mergeConfigObjects(current, value);
			continue;
		}

		merged[key] = cloneUnknown(value);
	}

	return merged;
}

function cloneConfigObject(value: ConfigObject): ConfigObject {
	const cloned: ConfigObject = {};
	for (const [key, entry] of Object.entries(value)) {
		cloned[key] = cloneUnknown(entry);
	}

	return cloned;
}

function cloneUnknown(value: unknown): unknown {
	if (Array.isArray(value)) {
		return value.map(entry => cloneUnknown(entry));
	}

	if (isConfigObject(value)) {
		return cloneConfigObject(value);
	}

	return value;
}

function asOptionalString(value: unknown): string | undefined {
	return typeof value === 'string' ? value : undefined;
}

function isConfigObject(value: unknown): value is ConfigObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
