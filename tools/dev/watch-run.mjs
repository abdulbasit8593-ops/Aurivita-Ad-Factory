// Print one line per change while an ad's factory run goes: clip status changes, stage changes, the run's status.
//   node tools/dev/watch-run.mjs <project id> [seconds between checks]
const [id, every = '45'] = process.argv.slice(2);
const seen = { clips: {}, status: null, stages: {} };
for (;;) {
  try {
    const r = await fetch(`http://localhost:3991/api/projects/${id}`);
    const p = await r.json(); const f = p.factory || p.project?.factory || {};
    if (f.status !== seen.status) { console.log(`RUN ${f.status}${f.error ? ` (${f.error})` : ''}`); seen.status = f.status; }
    for (const [k, v] of Object.entries(f.stages || {})) { const s = `${v.status || v}${v.note ? ` ${v.note}` : ''}`; if (seen.stages[k] !== s) { if (seen.stages[k] !== undefined || /running|done|error/.test(s)) console.log(`STAGE ${k}: ${s}`); seen.stages[k] = s; } }
    for (const [cid, c] of Object.entries(f.clips || {})) { const s = `${c.status}${c.qc?.score != null ? ` QC ${c.qc.score}/10` : ''}`; if (seen.clips[cid] !== s) { if (seen.clips[cid] !== undefined || !/^done/.test(s)) console.log(`CLIP ${cid}: ${s}${c.error ? ` - ${String(c.error).slice(0, 160)}` : ''}`); seen.clips[cid] = s; } }
    if (['done', 'error', 'paused', 'needs_balance', 'stopped', 'awaiting_review', 'review'].includes(f.status) && seen.started) { console.log(`RUN finished with status ${f.status}`); process.exit(0); }
    seen.started = true;
  } catch (e) { console.log(`watch: ${String(e.message).slice(0, 120)}`); }
  await new Promise((res) => setTimeout(res, Number(every) * 1000));
}
