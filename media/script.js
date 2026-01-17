// @ts-nocheck
(function () {
    const vscode = acquireVsCodeApi();
    const pipelineContainer = document.querySelector('.pipeline-container');
    const svg = document.getElementById('pipeline-svg');

    window.addEventListener('message', event => {
        const message = event.data;
        switch (message.type) {
            case 'update':
                updateContent(message.pipelineData); 
                vscode.setState({ pipelineData: message.pipelineData });
                return;
        }
    });

    const state = vscode.getState();
    if (state && state.pipelineData) {
        updateContent(state.pipelineData);
    }

    function updateContent(data) {
        if (!data || !pipelineContainer) return;

        const structure = processPipelineData(data);
        pipelineContainer.innerHTML = generateHtml(structure);

        // Ensure the SVG marker (the triangle tip) exists
        ensureSvgMarker();
        
        // Wait for DOM to paint so offsets are accurate
        setTimeout(drawArrows, 150);
    }

    function processPipelineData(data) {
        const stages = data.stages || ['build', 'test', 'deploy'];
        const pipeline = {};
        stages.forEach(s => pipeline[s] = []);

        Object.keys(data).forEach(key => {
            const job = data[key];
            if (key.startsWith('.') || typeof job !== 'object' || Array.isArray(job)) return;

            if (job.script || job.trigger || job.needs || job.extends) {
                const stageName = job.stage || 'test';
                if (pipeline[stageName]) {
                    pipeline[stageName].push({
                        name: key,
                        script: job.script || [],
                        image: job.image || null,
                        tags: job.tags || [],
                        needs: job.needs || []
                    });
                }
            }
        });
        return { stages, pipeline };
    }

    function generateHtml({ stages, pipeline }) {
        return stages.map(stage => `
            <div class="stage-column">
                <div class="stage-header">${stage}</div>
                ${pipeline[stage].length ? pipeline[stage].map(job => `
                    <div class="job-card" data-job-name="${job.name}" data-needs='${JSON.stringify(job.needs)}'>
                        <div class="job-title">${job.name}</div>
                        ${job.image ? `<div class="job-detail"> ${job.image}</div>` : ''}
                        ${job.script.length > 0 ? `<div class="job-detail"> ${job.script[0]}</div>` : ''}
                        <div class="tags">
                            ${job.tags.map(t => `<span class="tag-pill">${t}</span>`).join('')}
                        </div>
                    </div>
                `).join('') : '<div class="empty-stage">No jobs</div>'}
            </div>
        `).join('');
    }

    function ensureSvgMarker() {
        if (document.getElementById('arrowhead')) return;
        const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
        defs.innerHTML = `
            <marker id="arrowhead" markerWidth="10" markerHeight="7" refX="5" refY="5" orient="auto">
                <polygon points="0 0, 10 3.5, 0 7" fill="#b5b5b5" />
            </marker>
        `;
        svg.appendChild(defs);
    }

    function drawArrows() {
        if (!svg || !pipelineContainer) return;

        // CRITICAL: Match SVG size to the scrollable content size
        svg.setAttribute('width', pipelineContainer.scrollWidth);
        svg.setAttribute('height', pipelineContainer.scrollHeight);
        
        // Clear previous lines (keep defs)
        const paths = svg.querySelectorAll('path');
        paths.forEach(p => p.remove());

        const cards = document.querySelectorAll('.job-card');
        const cardMap = {};
        cards.forEach(c => cardMap[c.getAttribute('data-job-name')] = c);

        cards.forEach(card => {
            const rawNeeds = card.getAttribute('data-needs');
            if (!rawNeeds) return;

            try {
                const needs = JSON.parse(rawNeeds);
                needs.forEach(need => {
                    const targetName = typeof need === 'string' ? need : need.job;
                    const targetCard = cardMap[targetName];
                    if (targetCard) {
                        createLine(targetCard, card);
                    }
                });
            } catch (e) { console.error(e); }
        });
    }

    function createLine(startEl, endEl) {
        // Use offsetLeft/Top to get positions relative to the parent container
        // rather than the viewport, so scrolling doesn't break coordinates.
        const startX = startEl.offsetLeft + startEl.offsetWidth;
        const startY = startEl.offsetTop + (startEl.offsetHeight / 2);
        
        const endX = endEl.offsetLeft;
        const endY = endEl.offsetTop + (endEl.offsetHeight / 2);

        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        const curvature = Math.abs(endX - startX) / 2;
        
        // Cubic Bezier: M = Start, C = ControlPoint1, ControlPoint2, End
        const d = `M ${startX} ${startY} C ${startX + curvature} ${startY}, ${endX - curvature} ${endY}, ${endX} ${endY}`;
        
        path.setAttribute("d", d);
        path.setAttribute("stroke", "#b5b5b5");
        path.setAttribute("stroke-width", "1.5");
        path.setAttribute("fill", "none");
        path.setAttribute("marker-end", "url(#arrowhead)");
        
        svg.appendChild(path);
    }

    // Redraw on window resize
    window.addEventListener('resize', drawArrows);
}());