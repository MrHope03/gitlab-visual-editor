// @ts-nocheck
(function () {
    const vscode = acquireVsCodeApi();
    const pipelineContainer = document.querySelector('.pipeline-container');
    const svg = document.getElementById('pipeline-svg');
    const statusNode = document.getElementById('status');

    if (!pipelineContainer || !svg || !statusNode) {
        return;
    }

    pipelineContainer.addEventListener('click', event => {
        const target = event.target;

        if (!(target instanceof HTMLElement)) {
            return;
        }

        const toggleButton = target.closest('[data-action="toggle-details"]');
        if (toggleButton instanceof HTMLElement) {
            const card = toggleButton.closest('.job-card');
            if (card instanceof HTMLElement) {
                toggleJobDetails(card, toggleButton);
            }
            return;
        }

    });

    window.addEventListener('message', event => {
        const message = event.data;
        if (message?.type !== 'update') {
            return;
        }

        updateContent(message.pipelineData);
        updateStatus(message);
        vscode.setState({ pipelineData: message.pipelineData });
    });

    const state = vscode.getState();
    if (state?.pipelineData) {
        updateContent(state.pipelineData);
    } else {
        updateContent(null);
        updateStatus({ source: 'sample' });
    }

    window.addEventListener('resize', scheduleArrowDraw);

    function updateContent(data) {
        const structure = processPipelineData(data);
        pipelineContainer.innerHTML = generateHtml(structure);
        ensureSvgMarker();
        scheduleArrowDraw();
    }

    function updateStatus(message) {
        if (message?.error) {
            statusNode.textContent = `YAML error: ${message.error}`;
            statusNode.dataset.state = 'error';
            return;
        }

        if (message?.source === 'sample') {
            statusNode.textContent = 'Showing sample pipeline';
            statusNode.dataset.state = 'sample';
            return;
        }

        statusNode.textContent = 'Preview synced';
        statusNode.dataset.state = 'ready';
    }

    function processPipelineData(data) {
        const stages = Array.isArray(data?.stages) && data.stages.length > 0 ? [...data.stages] : ['.pre', 'build', 'test', 'deploy', '.post'];
        const pipeline = {};
        const metadata = data?.metadata && typeof data.metadata === 'object' ? data.metadata : {};
        const pipelineAllowed = data?.pipelineAllowed !== false;

        stages.forEach(stage => {
            pipeline[stage] = [];
        });

        const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
        jobs.forEach(job => {
            const stageName = typeof job.stage === 'string' ? job.stage : 'test';
            if (!pipeline[stageName]) {
                pipeline[stageName] = [];
                stages.push(stageName);
            }

            pipeline[stageName].push({
                ...job,
                script: toArray(job.script),
                before_script: toArray(job.before_script),
                after_script: toArray(job.after_script),
                services: toArray(job.services).filter(Boolean),
                rules: Array.isArray(job.rules) ? job.rules : [],
                tags: toArray(job.tags).filter(tag => typeof tag === 'string'),
                needs: toArray(job.needs),
            });
        });

        const hasJobs = jobs.length > 0;
        return { stages, pipeline, metadata, pipelineAllowed, isEmpty: !hasJobs };
    }

    function generateHtml({ stages, pipeline, metadata, isEmpty, pipelineAllowed }) {
        if (isEmpty) {
            return `
                <div class="empty-preview">
                    ${generateMetadataHtml(metadata)}
                    <div class="empty-preview-title">${pipelineAllowed ? 'No pipeline jobs to render' : 'Workflow rules skip this pipeline'}</div>
                    <div class="empty-preview-copy">${pipelineAllowed ? 'No jobs match the current rules in this file.' : 'The top-level workflow rules prevent this pipeline from running with the current preview context.'}</div>
                </div>
            `;
        }

        const metadataHtml = generateMetadataHtml(metadata);
        const childPanels = [];
        const stagesHtml = stages.map(stage => `
            <section class="stage-column">
                <header class="stage-header">${escapeHtml(stage)}</header>
                ${pipeline[stage].length ? pipeline[stage].map(job => {
                    const needs = encodeURIComponent(JSON.stringify(job.needs || []));
                    const details = generateJobDetails(job);
                    const childPipelineId = job.childPipeline ? buildChildPipelineId(job.name) : '';
                    const childPipelineHtml = generateChildPipelineHtml(job.childPipeline, childPipelineId, job.name);
                    if (childPipelineHtml) {
                        childPanels.push(childPipelineHtml);
                    }
                    const hasDetails = details.length > 0 || job.tags.length > 0 || Boolean(childPipelineId);
                    return `
                        <article class="job-card" data-job-name="${escapeAttribute(job.name)}" data-needs="${needs}" ${childPipelineId ? `data-child-target="${escapeAttribute(childPipelineId)}"` : ''}>
                            <div class="job-title-row">
                                <div class="job-title">${escapeHtml(job.name)}</div>
                                <div class="job-actions">
                                    ${hasDetails ? `
                                        <button class="toggle-btn" type="button" data-action="toggle-details" aria-expanded="false" title="Show job details">
                                            Details
                                        </button>
                                    ` : ''}
                                </div>
                            </div>
                            ${hasDetails ? `
                                <div class="job-details-panel" hidden>
                                    ${details}
                                    ${job.tags.length > 0 ? `<div class="tags">${job.tags.map(tag => `<span class="tag-pill">${escapeHtml(tag)}</span>`).join('')}</div>` : ''}
                                </div>
                            ` : ''}
                        </article>
                    `;
                }).join('') : `
                    <div class="empty-stage">
                        <span>No jobs</span>
                    </div>
                `}
            </section>
        `).join('');

        return `
            ${metadataHtml}
            <div class="pipeline-stages">
                ${stagesHtml}
            </div>
            ${childPanels.length > 0 ? `
                <section class="child-pipelines-root">
                    ${childPanels.join('')}
                </section>
            ` : ''}
        `;
    }

    function generateJobDetails(job) {
        const details = [];

        if (job.image) {
            details.push(renderDetail('Image', job.image));
        }

        if (job.script.length > 0) {
            details.push(renderDetail('Script', summarizeList(job.script)));
        }

        if (job.before_script.length > 0) {
            details.push(renderDetail('Before', summarizeList(job.before_script)));
        }

        if (job.after_script.length > 0) {
            details.push(renderDetail('After', summarizeList(job.after_script)));
        }

        if (job.services.length > 0) {
            details.push(renderDetail('Services', job.services.join(', ')));
        }

        if (job.artifacts?.paths?.length) {
            details.push(renderDetail('Artifacts', `${job.artifacts.paths.length} paths`));
        }

        if (job.cache?.paths?.length) {
            details.push(renderDetail('Cache', `${job.cache.paths.length} paths`));
        }

        if (job.environment?.name) {
            details.push(renderDetail('Environment', job.environment.name));
        }

        if (job.when && job.when !== 'on_success') {
            details.push(renderDetail('When', job.when));
        }

        if (job.rules.length > 0) {
            details.push(renderDetail('Rules', `${job.rules.length} rules`));
        }

        if (job.needs.length > 0) {
            details.push(renderDetail('Needs', `${job.needs.length} jobs`));
        }

        if (job.allow_failure) {
            details.push(renderDetail('Status', 'Allow failure'));
        }

        if (job.interruptible) {
            details.push(renderDetail('Interrupt', 'Interruptible'));
        }

        if (job.trigger) {
            details.push(renderDetail('Trigger', 'Expands downstream pipeline'));
        }

        return details.join('');
    }

    function generateChildPipelineHtml(childPipeline, pipelineId, parentJobName) {
        if (!childPipeline || !Array.isArray(childPipeline.jobs) || childPipeline.jobs.length === 0) {
            return '';
        }

        const structure = processPipelineData(childPipeline);
        const childStages = structure.stages.filter(stage => Array.isArray(structure.pipeline[stage]) && structure.pipeline[stage].length > 0);
        if (childStages.length === 0) {
            return '';
        }

        return `
            <section class="child-pipeline-panel" id="${escapeAttribute(pipelineId)}" data-parent-job="${escapeAttribute(parentJobName)}" hidden>
                <header class="child-pipeline-panel-header">
                    <div class="child-pipeline-kicker">Downstream pipeline</div>
                    <div class="child-pipeline-title">Triggered by ${escapeHtml(parentJobName)}</div>
                </header>
                <div class="child-pipeline-shell">
                    <div class="child-pipeline-stages">
                    ${childStages.map(stage => `
                        <section class="child-stage-column">
                            <header class="child-stage-header">${escapeHtml(stage)}</header>
                            <div class="child-stage-body">
                                ${structure.pipeline[stage].map(job => `
                                    <article class="child-job-card">
                                        <div class="child-job-name">${escapeHtml(job.name)}</div>
                                        ${job.needs.length > 0 ? `<div class="child-job-meta">needs ${escapeHtml(String(job.needs.length))}</div>` : ''}
                                        ${job.when && job.when !== 'on_success' ? `<div class="child-job-meta">${escapeHtml(job.when)}</div>` : ''}
                                    </article>
                                `).join('')}
                            </div>
                        </section>
                    `).join('')}
                    </div>
                </div>
            </section>
        `;
    }

    function renderDetail(label, value) {
        return `
            <div class="job-detail">
                <span class="job-detail-label">${escapeHtml(label)}</span>
                <span class="job-detail-value">${escapeHtml(String(value))}</span>
            </div>
        `;
    }

    function generateMetadataHtml(metadata) {
        const variableItems = [];

        if (metadata.variables && Object.keys(metadata.variables).length > 0) {
            variableItems.push(
                ...Object.entries(metadata.variables).map(([key, value]) => renderMetadataItem(key, stringifyValue(value)))
            );
        }

        if (variableItems.length === 0) {
            return '';
        }

        return `
            <section class="pipeline-meta">
                ${renderMetadataSection('Variables', variableItems.join(''), variableItems.length === 0)}
            </section>
        `;
    }

    function renderMetadataSection(title, content, isEmpty) {
        return `
            <section class="meta-section">
                <header class="meta-section-title">${escapeHtml(title)}</header>
                <div class="meta-section-body">
                    ${isEmpty ? '<div class="meta-empty">None</div>' : content}
                </div>
            </section>
        `;
    }

    function renderMetadataItem(label, value) {
        return `
            <div class="meta-item">
                <div class="meta-item-label">${escapeHtml(label)}</div>
                <div class="meta-item-separator">:</div>
                <div class="meta-item-value">${escapeHtml(value)}</div>
            </div>
        `;
    }

    function ensureSvgMarker() {
        if (document.getElementById('arrowhead')) {
            return;
        }

        const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
        defs.innerHTML = `
            <marker id="arrowhead" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
                <polygon points="0 0, 10 3.5, 0 7" fill="#8a8d91" />
            </marker>
        `;
        svg.appendChild(defs);
    }

    function scheduleArrowDraw() {
        requestAnimationFrame(() => {
            requestAnimationFrame(drawArrows);
        });
    }

    function drawArrows() {
        svg.setAttribute('width', String(pipelineContainer.scrollWidth));
        svg.setAttribute('height', String(pipelineContainer.scrollHeight));

        Array.from(svg.querySelectorAll('path')).forEach(path => path.remove());

        const cards = Array.from(document.querySelectorAll('.job-card'));
        const cardMap = new Map(cards.map(card => [card.getAttribute('data-job-name'), card]));

        cards.forEach(card => {
            const encodedNeeds = card.getAttribute('data-needs');
            if (!encodedNeeds) {
                return;
            }

            let needs;
            try {
                needs = JSON.parse(decodeURIComponent(encodedNeeds));
            } catch {
                needs = [];
            }

            needs.forEach(need => {
                const targetName = typeof need === 'string' ? need : need?.job;
                const targetCard = cardMap.get(targetName);
                if (targetCard) {
                    createLine(targetCard, card);
                }
            });

        });
    }

    function createLine(startEl, endEl) {
        const startX = startEl.offsetLeft + startEl.offsetWidth;
        const startY = startEl.offsetTop + (startEl.offsetHeight / 2);
        const endX = endEl.offsetLeft;
        const endY = endEl.offsetTop + (endEl.offsetHeight / 2);
        const curvature = Math.max(40, Math.abs(endX - startX) / 2);

        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        const d = `M ${startX} ${startY} C ${startX + curvature} ${startY}, ${endX - curvature} ${endY}, ${endX} ${endY}`;

        path.setAttribute('d', d);
        path.setAttribute('stroke', '#8a8d91');
        path.setAttribute('stroke-width', '1.5');
        path.setAttribute('fill', 'none');
        path.setAttribute('marker-end', 'url(#arrowhead)');
        svg.appendChild(path);
    }

    function toggleJobDetails(card, button) {
        const panel = card.querySelector('.job-details-panel');
        if (!(panel instanceof HTMLElement)) {
            return;
        }

        const isExpanded = !panel.hasAttribute('hidden');
        if (isExpanded) {
            panel.setAttribute('hidden', '');
            card.dataset.expanded = 'false';
            button.setAttribute('aria-expanded', 'false');
            button.textContent = 'Details';
            button.title = 'Show job details';
        } else {
            panel.removeAttribute('hidden');
            card.dataset.expanded = 'true';
            button.setAttribute('aria-expanded', 'true');
            button.textContent = 'Hide';
            button.title = 'Hide job details';
        }

        toggleChildPipeline(card, !isExpanded);

        scheduleArrowDraw();
    }

    function toggleChildPipeline(card, shouldShow) {
        const childTargetId = card.getAttribute('data-child-target');
        if (!childTargetId) {
            return;
        }

        const childPanel = document.getElementById(childTargetId);
        if (!(childPanel instanceof HTMLElement)) {
            return;
        }

        if (shouldShow) {
            childPanel.removeAttribute('hidden');
        } else {
            childPanel.setAttribute('hidden', '');
        }
    }

    function buildChildPipelineId(jobName) {
        return `child-pipeline-${String(jobName).replace(/[^a-zA-Z0-9_-]/g, '-')}`;
    }

    function summarizeList(values) {
        if (values.length === 0) {
            return '';
        }

        return values.length > 1 ? `${values[0]} (+${values.length - 1} more)` : values[0];
    }

    function stringifyValue(value) {
        if (typeof value === 'string') {
            return value;
        }

        if (typeof value === 'number' || typeof value === 'boolean') {
            return String(value);
        }

        try {
            return JSON.stringify(value);
        } catch {
            return String(value);
        }
    }

    function toArray(value) {
        if (Array.isArray(value)) {
            return value;
        }

        if (value === undefined || value === null) {
            return [];
        }

        return [value];
    }

    function escapeHtml(value) {
        return String(value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function escapeAttribute(value) {
        return escapeHtml(value);
    }
}());
