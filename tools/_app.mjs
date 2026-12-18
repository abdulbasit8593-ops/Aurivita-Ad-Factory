// Shared loader for the tools/ scripts: the app's own modules, found from this file, so the scripts work in any folder
// the app is unpacked to.
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
export const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const imp = (rel) => import(pathToFileURL(path.join(APP, 'server', rel)).href);

/** settings, project, factory dir, plan, script, style, stills, voices for one project id. */
export async function load(id) {
  const { getSettings, getProject } = await imp('lib/store.js');
  const { readJSON, fdir } = await imp('factory/util.js');
  const project = getProject(id); if (!project) throw new Error(`No project "${id}" in ${path.join(APP, 'data', 'projects')}`);
  const plan = readJSON(path.join(fdir(project, 'plan'), 'clips.json'));
  const ctx = { script: readJSON(path.join(fdir(project, 'script'), 'script.json')), style: readJSON(path.join(fdir(project, 'reference'), 'style.json')), plan, stills: readJSON(path.join(fdir(project, 'stills'), 'stills.json'), {}), voices: readJSON(path.join(fdir(project, 'voices'), 'voices.json'), {}) };
  return { settings: getSettings(), project, dir: fdir(project), clipsDir: fdir(project, 'clips'), qcDir: fdir(project, 'qc'), plan, ctx };
}
