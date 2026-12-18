import Anthropic from '@anthropic-ai/sdk';
import { spawn, execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

// ---------------------------------------------------------------- Claude Code (the default, no API key)
// The app runs only on the user's laptop, so every Claude call goes through the local Claude Code CLI with the
// user's own sign-in: `claude -p` in a locked-down mode (no tools, no MCP servers, no skills, no saved session, its
// own system prompt), pictures sent as content blocks, the answer forced into the JSON schema. An API key is only
// used when settings.claudeRunner is 'api'.
const CLAUDE_BIN = process.env.CLAUDE_CODE_BIN || 'claude';
export const usesClaudeCode = (settings) => (settings?.claudeRunner || 'claude-code') !== 'api';
const MAX_PARALLEL = Number(process.env.CLAUDE_CODE_PARALLEL) || 6;
let active = 0; const waiting = [];
const slot = () => (active < MAX_PARALLEL ? (active++, Promise.resolve()) : new Promise(r => waiting.push(() => { active++; r(); })));
const release = () => { active--; const next = waiting.shift(); if (next) next(); };

let info = null;
/** Is the Claude Code CLI installed? (cached for a minute) */
export async function claudeCodeInfo(force = false) {
  if (info && !force && Date.now() - info.at < 60000) return info;
  info = await new Promise(res => execFile(CLAUDE_BIN, ['--version'], { timeout: 20000, windowsHide: true }, (err, out) => res(err
    ? { ok: false, error: 'Claude Code is not installed on this computer, or "claude" is not on the PATH.', at: Date.now() }
    : { ok: true, version: String(out).trim(), at: Date.now() })));
  return info;
}

async function askViaClaudeCode({ settings, system, content, schema, timeoutMin = 15 }) {
  const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : content;
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--json-schema', JSON.stringify(schema), '--tools', '', '--strict-mcp-config', '--no-session-persistence',
    '--disable-slash-commands', '--setting-sources', 'project', '--system-prompt', system || 'Answer through the JSON schema.'];
  if (settings?.claudeCodeModel) args.push('--model', settings.claudeCodeModel);
  const env = { ...process.env }; delete env.ANTHROPIC_API_KEY; // always the user's own Claude Code sign-in
  const cwd = path.join(os.tmpdir(), 'aurivita-ad-factory-claude'); fs.mkdirSync(cwd, { recursive: true });
  await slot();
  let out;
  try {
    out = await new Promise((resolve, reject) => {
      const p = spawn(CLAUDE_BIN, args, { cwd, env, windowsHide: true });
      let so = ''; let se = '';
      const timer = setTimeout(() => { try { p.kill(); } catch { /* gone */ } reject(new Error(`Claude Code did not answer within ${timeoutMin} minutes.`)); }, timeoutMin * 60 * 1000); // a whole ad's plan takes longer (2026-12-12: Ad 15 ran past 15 min)
      p.stdout.on('data', d => { so += d; });
      p.stderr.on('data', d => { se += d; });
      p.on('error', e => { clearTimeout(timer); reject(new Error(`Claude Code could not start (${e.message}). Install it and sign in once by running "claude" in a terminal.`)); });
      p.on('close', code => { clearTimeout(timer); resolve({ code, so, se }); });
      p.stdin.on('error', () => {});
      p.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: blocks } }) + '\n');
      p.stdin.end();
    });
  } finally { release(); }
  const lines = out.so.split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const res = lines.find(l => l.type === 'result');
  if (!res) throw new Error(`Claude Code gave no answer${out.se ? `: ${out.se.trim().slice(0, 300)}` : ''}${/log ?in|auth|credential/i.test(out.se) ? ' Sign in once by running "claude" in a terminal.' : ''}`);
  if (res.is_error) {
    const msg = String(res.result || res.subtype || 'error');
    throw Object.assign(new Error(/limit|usage/i.test(msg) ? `Claude Code hit your plan's usage limit: ${msg.slice(0, 200)}` : `Claude Code: ${msg.slice(0, 300)}`), { claudeCode: true, transient: /overloaded|network|ECONN|timed? ?out/i.test(msg) });
  }
  let data = res.structured_output;
  if (data == null) {
    const t = String(res.result || '');
    try { data = JSON.parse(t); } catch { const m = t.match(/\{[\s\S]*\}/); if (m) data = JSON.parse(m[0]); }
  }
  if (data == null) throw new Error('Claude Code did not return JSON. Raw: ' + String(res.result || '').slice(0, 200));
  // the session's main model is in the init line; modelUsage also lists the small helper model Claude Code uses
  const model = lines.find(l => l.type === 'system' && l.model)?.model || Object.entries(res.modelUsage || {}).sort((x, y) => (y[1]?.outputTokens || 0) - (x[1]?.outputTokens || 0))[0]?.[0] || 'claude-code';
  return { data, usage: res.usage, model, viaClaudeCode: true };
}

export function hasKey(settings) {
  if (usesClaudeCode(settings)) return true; // the local Claude Code sign-in; a missing CLI shows in Settings and on the first call
  return Boolean(settings.anthropicApiKey || process.env.ANTHROPIC_API_KEY);
}

export function client(settings) {
  if (!hasKey(settings)) throw new Error('No AI API key configured. Open Settings and paste your API key.');
  return new Anthropic({ apiKey: settings.anthropicApiKey || undefined, maxRetries: 2, timeout: 10 * 60 * 1000 });
}

export async function listModels(settings) {
  if (usesClaudeCode(settings)) { const i = await claudeCodeInfo(); return i.ok ? [{ id: settings.claudeCodeModel || 'claude-code', name: `Claude Code ${i.version}${settings.claudeCodeModel ? ` (${settings.claudeCodeModel})` : ' (its default model)'}` }] : []; }
  const c = client(settings);
  const out = [];
  for await (const m of c.models.list()) {
    out.push({ id: m.id, name: m.display_name || m.id, created: m.created_at, maxInput: m.max_input_tokens, maxOutput: m.max_tokens });
  }
  return out;
}

// Effort / output_config are accepted on the 4.6+ families; older models reject them.
function supportsEffort(model) {
  return /claude-(opus|sonnet|haiku|fable|mythos)-5/.test(model) || /claude-(opus|sonnet)-4-[678]/.test(model) || /opus-4-5/.test(model);
}

/**
 * Ask Claude for a JSON object matching `schema`. Uses structured outputs when the model
 * supports them and falls back to prompt-enforced JSON otherwise.
 * content: string or array of content blocks (images / documents allowed).
 */
const sleepMs = (ms) => new Promise(r => setTimeout(r, ms));
const isTransient = (e) => [408, 409, 500, 502, 503, 504, 529].includes(e?.status) || /terminated|fetch failed|ECONNRESET|ETIMEDOUT|socket hang up|other side closed|overloaded|Connection error|network/i.test(String(e?.message || ''));

/** askJSON with retries: dropped connections and overloads are retried (3 more times, 10/30/60 s), and a
 *  reply cut off by the output limit is asked again once with the model's full output budget. */
export async function askJSON(opts) {
  if (usesClaudeCode(opts.settings)) {
    for (let i = 0; ; i++) {
      try { return await askViaClaudeCode(opts); }
      catch (e) { if (!e?.transient || i >= 2) throw e; await sleepMs([15, 45][i] * 1000); }
    }
  }
  let maxTokens = opts.maxTokens || 64000; let grew = false;
  for (let i = 0; ; i++) {
    try { return await askOnce({ ...opts, maxTokens }); }
    catch (e) {
      if (e?.code === 'max_tokens' && !grew && maxTokens < 128000) { grew = true; maxTokens = 128000; i--; continue; }
      if (e?.code === 'max_tokens') throw new Error('The AI hit the output token limit before finishing. Split the script into shorter briefs.');
      if (!isTransient(e?.cause || e) || i >= 3) throw e;
      await sleepMs([10, 30, 60][i] * 1000);
    }
  }
}

async function askOnce({ settings, system, content, schema, maxTokens = 64000 }) {
  const c = client(settings);
  const model = settings.claudeModel || 'claude-opus-5-5';
  const base = { model, max_tokens: maxTokens, system, messages: [{ role: 'user', content }] };
  const outputConfig = supportsEffort(model) ? { effort: settings.effort || 'medium' } : {};
  try {
    // Streaming keeps long structured outputs (and the thinking that precedes them) clear of HTTP timeouts.
    const res = await c.messages.stream({ ...base, output_config: { ...outputConfig, format: { type: 'json_schema', schema } } }).finalMessage();
    return parse(res);
  } catch (e) {
    const msg = String(e?.message || '');
    if (e?.status === 400 && /output_config|format|json_schema|effort/i.test(msg)) {
      const res = await c.messages.stream({
        ...base,
        system: `${system}\n\nRespond with ONLY a single JSON object that matches this JSON schema. No prose, no markdown fences.\n${JSON.stringify(schema)}`,
      }).finalMessage();
      return parse(res);
    }
    if (e?.code === 'max_tokens') throw e;
    throw Object.assign(friendly(e), { cause: e });
  }
}

/** Turn SDK errors into one readable sentence for the activity log and UI. */
function friendly(e) {
  const inner = e?.error?.error?.message || e?.error?.message;
  const msg = inner || e?.message || String(e);
  if (/credit balance is too low/i.test(msg)) return new Error('The AI account is out of credit. Add credits to the API account (Plans & Billing), then run this step again.');
  if (e?.status === 401) return new Error('The AI provider rejected the API key. Check it in Settings.');
  if (e?.status === 429) return new Error('AI rate limit hit. Wait a minute and retry.');
  if (e?.status === 529 || /overloaded/i.test(msg)) return new Error('The AI is overloaded right now. Retry in a minute.');
  return new Error(msg);
}

function parse(res) {
  if (res.stop_reason === 'refusal') {
    throw new Error('The AI declined this request' + (res.stop_details?.explanation ? ': ' + res.stop_details.explanation : '.'));
  }
  if (res.stop_reason === 'max_tokens') throw Object.assign(new Error('The AI hit the output token limit before finishing.'), { code: 'max_tokens' });
  const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
  let data;
  try { data = JSON.parse(text); }
  catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('The AI did not return JSON. Raw: ' + text.slice(0, 200));
    data = JSON.parse(m[0]);
  }
  return { data, usage: res.usage, model: res.model };
}

export async function ping(settings) {
  if (usesClaudeCode(settings)) {
    const i = await claudeCodeInfo(true);
    if (!i.ok) return { ok: false, runner: 'claude-code', error: i.error };
    const r = await askViaClaudeCode({ settings, system: 'Reply through the JSON schema.', content: 'Reply with the single word OK.', schema: { type: 'object', additionalProperties: false, required: ['reply'], properties: { reply: { type: 'string' } } } });
    return { ok: true, runner: 'claude-code', version: i.version, model: r.model, text: r.data.reply };
  }
  const c = client(settings);
  const res = await c.messages.create({
    model: settings.claudeModel || 'claude-opus-5-5',
    max_tokens: 64,
    messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
  });
  return { ok: true, model: res.model, text: res.content.find(b => b.type === 'text')?.text || '' };
}
