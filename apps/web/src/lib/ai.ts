import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import type { Alert, RiskFactor } from '@traceguard/shared-types';

export interface AnalysisResult {
  provider: 'claude' | 'local';
  model?: string;
  pattern: string;
  reason: string;
  steps: string[];
}

const SYSTEM = `You are a security operations analyst assistant for TraceGuard, a behavioral security platform.
Given structured alert evidence, return ONLY valid JSON with exactly these keys:
{
  "pattern": "2-3 sentences describing what behavioral pattern the signals form together.",
  "reason": "2-3 sentences on why this warrants investigation, referencing specific evidence.",
  "steps": ["Step 1 as a complete sentence.", "Step 2.", "Step 3."]
}

Strict rules:
- Respond with JSON only — no markdown, no preamble, no trailing text.
- Base everything ONLY on the evidence provided. Do not invent facts, IPs, or data.
- Do NOT label the user as malicious, compromised, or guilty. Frame as suspicious activity warranting investigation.
- Describe observable behavior and deviations, never intent, motive, or personality.
- steps array must have 2-3 items.`;

function alertSummary(alert: Alert): string {
  const factors = (alert.evidence?.factors as RiskFactor[] | undefined) ?? [];
  const seq = (alert.evidence?.sequence as string[] | undefined) ?? [];
  return [
    `Alert: ${alert.title}`,
    `Severity: ${alert.severity} (risk score ${alert.riskScore}/100)`,
    `User: ${alert.userId} (role: ${alert.userRole})`,
    `Applications: ${alert.applicationIds.join(', ') || 'n/a'}`,
    `Summary reason: ${alert.reason}`,
    '',
    'Contributing risk factors:',
    ...factors.map((f) => `- ${f.signalType}: ${f.description} (weight +${f.contribution})`),
    seq.length ? `\nObserved action sequence: ${seq.join(' → ')}` : '',
    '',
    'Evidence timeline:',
    ...alert.timeline.map((t) => `- [${t.kind}] ${t.summary}`),
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Produce a natural-language abnormality assessment for an alert. Uses Claude
 * when ANTHROPIC_API_KEY is configured; otherwise falls back to a local,
 * deterministic analysis so the feature always works offline (per spec).
 */
export async function analyzeAlert(alert: Alert): Promise<AnalysisResult> {
  const summary = alertSummary(alert);

  if (process.env.ANTHROPIC_API_KEY) {
    const model = process.env.ANTHROPIC_MODEL ?? 'claude-opus-5-5';
    try {
      const client = new Anthropic({
        apiKey: process.env.ANTHROPIC_API_KEY,
        // Support a custom Anthropic-compatible gateway (e.g. a corporate proxy).
        ...(process.env.ANTHROPIC_BASE_URL ? { baseURL: process.env.ANTHROPIC_BASE_URL } : {}),
      });
      // Kept to the widely-compatible Messages shape (no output_config/thinking)
      // so it works across gateways and older models.
      const res = await client.messages.create({
        model,
        max_tokens: 1200,
        system: SYSTEM,
        messages: [{ role: 'user', content: summary }],
      });
      const text = res.content
        .map((b) => (b.type === 'text' ? b.text : ''))
        .join('\n')
        .trim();
      if (text) {
        // Strip any accidental markdown code fences before parsing.
        const json = text.replace(/^```[a-z]*\n?/i, '').replace(/\n?```$/i, '').trim();
        const parsed = JSON.parse(json) as { pattern: string; reason: string; steps: string[] };
        return { provider: 'claude', model, ...parsed };
      }
    } catch {
      // Fall through to local analysis on any API error.
    }
  }

  return { provider: 'local', ...localAnalysis(alert) };
}

/** Transparent local analysis composed from the structured evidence. */
function localAnalysis(alert: Alert): { pattern: string; reason: string; steps: string[] } {
  const factors = (alert.evidence?.factors as RiskFactor[] | undefined) ?? [];
  const types = new Set(factors.map((f) => f.signalType));

  const observations: string[] = [];
  if (types.has('UNAUTHORIZED_ACCESS')) observations.push('attempts to reach resources the user lacks permission for');
  if (types.has('PERMISSION_CHANGE')) observations.push('a permission or role change');
  if (types.has('VOLUME_ANOMALY')) observations.push('an unusually large data export/download');
  if (types.has('OFF_HOURS_ACTIVITY')) observations.push("activity outside the user's normal hours");
  if (types.has('FREQUENCY_SPIKE')) observations.push("a burst of activity well above the user's baseline rate");
  if (types.has('PEER_DEVIATION')) observations.push('activity far above same-role peers');
  if (types.has('NEW_RESOURCE_ACCESS')) observations.push('access to resources not seen before for this user');
  if (types.has('UNUSUAL_SEQUENCE') || types.has('CORRELATED_SEQUENCE')) observations.push('a known suspicious action sequence');
  if (types.has('REPEATED_LOGIN_FAILURE')) observations.push('repeated failed logins before success');

  const obsList = observations.length
    ? `The evidence includes ${observations.slice(0, -1).join(', ')}${observations.length > 1 ? ', and ' : ''}${observations.at(-1)}.`
    : 'Multiple correlated signals deviate from the established baseline.';

  const pattern =
    `Suspicious activity detected for ${alert.userId} (${alert.userRole}) — investigation recommended. ` +
    `The correlated signals produced a ${alert.severity} risk score of ${alert.riskScore}/100. ` +
    obsList;

  const reason =
    `These signals deviate meaningfully from the user's established baseline and peer group. ` +
    `The combination of ${factors.length} contributing factors triggered this ${alert.severity} alert. ` +
    `Review is warranted before determining whether the activity was authorized.`;

  const steps: string[] = ['Confirm with the user (or their manager) whether this activity was expected.'];
  if (types.has('UNAUTHORIZED_ACCESS')) steps.push('Review access-control logs and consider session containment if attempts continue.');
  if (types.has('VOLUME_ANOMALY')) steps.push('Inspect the exported dataset and verify a legitimate business justification.');
  if (types.has('PERMISSION_CHANGE')) steps.push('Verify the permission change went through the normal approval process.');
  if (steps.length < 2) steps.push('Cross-reference with recent tickets or change requests for a business justification.');

  return { pattern, reason, steps: steps.slice(0, 3) };
}
