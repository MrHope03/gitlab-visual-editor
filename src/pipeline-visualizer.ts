import * as yaml from 'js-yaml';

export interface PipelineJob {
    name: string;
    stage: string;
    dependencies?: string[];
    script?: string[];
    needs?: string[];
}

export interface PipelineStage {
    name: string;
    jobs: PipelineJob[];
}

export class GitlabYamlToHtmlConverter {
    private yamlContent: string;

    constructor(yamlContent: string) {
        this.yamlContent = yamlContent;
    }

    /**
     * Converts GitLab CI/CD YAML to HTML with pipeline diagram
     */
    public convertToHtml(): string {
        try {
            const pipeline = yaml.load(this.yamlContent) as any;

            if (!pipeline) {
                return this.getErrorHtml('Invalid YAML content');
            }

            const stages = this.extractStages(pipeline);
            const jobs = this.extractJobs(pipeline);

            return this.generatePipelineHtml(stages, jobs);
        } catch (error) {
            return this.getErrorHtml(`Error parsing YAML: ${error}`);
        }
    }

    private extractStages(pipeline: any): string[] {
        const stages = pipeline.stages || [];
        return stages;
    }

    private extractJobs(pipeline: any): PipelineJob[] {
        const jobs: PipelineJob[] = [];

        for (const [jobName, jobConfig] of Object.entries(pipeline)) {
            // Skip reserved keywords
            if (['stages', 'variables', 'include', 'default'].includes(jobName)) {
                continue;
            }

            if (typeof jobConfig === 'object' && jobConfig !== null) {
                const job = jobConfig as any;
                jobs.push({
                    name: jobName,
                    stage: job.stage || 'test',
                    dependencies: job.dependencies || [],
                    script: job.script || [],
                    needs: job.needs || []
                });
            }
        }

        return jobs;
    }

    private generatePipelineHtml(stages: string[], jobs: PipelineJob[]): string {
        const stageMap = new Map<string, PipelineJob[]>();

        // Group jobs by stage
        jobs.forEach(job => {
            if (!stageMap.has(job.stage)) {
                stageMap.set(job.stage, []);
            }
            stageMap.get(job.stage)!.push(job);
        });

        // Ensure stages are in order
        const orderedStages = stages.length > 0 ? stages : Array.from(stageMap.keys());

        let html = `
            <div class="pipeline-diagram">
                <h2>GitLab CI/CD Pipeline</h2>
                <div class="stages-container">
        `;

        orderedStages.forEach((stageName, stageIndex) => {
            const stageJobs = stageMap.get(stageName) || [];
            html += this.generateStageHtml(stageName, stageJobs, stageIndex);
        });

        html += `
                </div>
            </div>
            <style>
                .pipeline-diagram {
                    font-family: Arial, sans-serif;
                    padding: 20px;
                }
                .stages-container {
                    display: flex;
                    gap: 20px;
                    overflow-x: auto;
                    padding: 10px;
                }
                .stage {
                    min-width: 200px;
                    border: 2px solid #ddd;
                    border-radius: 8px;
                    padding: 10px;
                    background-color: #f9f9f9;
                }
                .stage-header {
                    font-weight: bold;
                    margin-bottom: 10px;
                    color: #333;
                    border-bottom: 1px solid #ccc;
                    padding-bottom: 5px;
                }
                .job {
                    background-color: #fff;
                    border: 1px solid #ccc;
                    border-radius: 4px;
                    padding: 8px;
                    margin-bottom: 8px;
                    box-shadow: 0 2px 4px rgba(0,0,0,0.1);
                }
                .job-name {
                    font-weight: bold;
                    color: #2c5aa0;
                }
                .job-details {
                    font-size: 0.9em;
                    color: #666;
                    margin-top: 4px;
                }
                .error-message {
                    color: #d32f2f;
                    background-color: #ffebee;
                    padding: 10px;
                    border-radius: 4px;
                    border: 1px solid #ffcdd2;
                }
            </style>
        `;

        return html;
    }

    private generateStageHtml(stageName: string, jobs: PipelineJob[], stageIndex: number): string {
        let html = `
            <div class="stage">
                <div class="stage-header">${stageName}</div>
        `;

        jobs.forEach(job => {
            html += `
                <div class="job">
                    <div class="job-name">${job.name}</div>
                    <div class="job-details">
                        ${job.script ? `Script: ${job.script.join(', ')}` : ''}
                        ${job.needs && job.needs.length > 0 ? `<br>Needs: ${job.needs.join(', ')}` : ''}
                    </div>
                </div>
            `;
        });

        html += `</div>`;
        return html;
    }

    private getErrorHtml(message: string): string {
        return `
            <div class="error-message">
                <strong>Error:</strong> ${message}
            </div>
            <style>
                .error-message {
                    color: #d32f2f;
                    background-color: #ffebee;
                    padding: 10px;
                    border-radius: 4px;
                    border: 1px solid #ffcdd2;
                }
            </style>
        `;
    }
}