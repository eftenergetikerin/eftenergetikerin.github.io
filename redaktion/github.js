import { base64 } from './vault.js';
import { SECTIONS, FILES, allFiles, fileError, validate } from './validation.js';
const DATA_FOLDER = 'data/editor';
const BRANCH = 'main';
const PDF_BRANCH = 'pdf';
const SUBJECT_PREFIX = 'Redaktion: ';
class GitHubError extends Error {
  constructor(text, kind = 'failure') { super(text); this.kind = kind; }
}
const safely = (action) => async (...a) => {
  try { return await action(...a); } catch (e) {
    console.error(e.message);
    return { ok: false, kind: e instanceof GitHubError ? e.kind : 'failure' };
  }
};
async function request(access, path, init = {}, format = 'application/vnd.github+json') {
  let r;
  try {
    r = await fetch(access.api + path, {
      ...init,
      cache: 'no-store',
      headers: { Authorization: `Bearer ${access.token}`, Accept: format, 'X-GitHub-Api-Version': '2022-11-28' },
    });
  } catch { throw new GitHubError('No connection to GitHub', 'network'); }
  if (!r.ok) throw new GitHubError(`GitHub responds with ${r.status}`, [401, 403, 404].includes(r.status) ? 'github' : 'failure');
  return r;
}
const json = async (...a) => (await request(...a)).json();
const graphql = (access, query, variables) => json(access, '/graphql', { method: 'POST', body: JSON.stringify({ query, variables }) });
const READ = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    ref(qualifiedName: "refs/heads/${BRANCH}") { target { oid ... on Commit {
      history(first: 10, path: "${DATA_FOLDER}") { nodes { oid messageHeadline committedDate } }
    } } }
    folder: object(expression: "${BRANCH}:${DATA_FOLDER}") { ... on Tree { entries { name object { oid ... on Blob { text } } } } }
    terms: object(expression: "${BRANCH}:data/workshops.yml") { ... on Blob { text } }
    ${Object.entries(FILES).map(([kind, { folder }]) => `${kind}: object(expression: "${BRANCH}:${folder}") { ... on Tree { entries { name } } }`).join('\n    ')}
  }
}`;
export const titleOf = (name) => name.replace(/\.pdf$/, '');
async function read(access) {
  const [owner, name] = access.repo.split('/');
  const { data, errors } = await graphql(access, READ, { owner, name });
  const repo = data?.repository;
  if (!repo?.ref || !repo.folder) throw new GitHubError(errors?.[0]?.message ?? `${DATA_FOLDER} is missing`, repo ? 'failure' : 'github');
  const blobs = Object.fromEntries(repo.folder.entries.map((e) => [e.name, e.object]));
  const content = (b) => JSON.parse(blobs[`${b}.json`].text);
  return {
    head: repo.ref.target.oid,
    sections: Object.fromEntries(Object.keys(SECTIONS).map((b) => [b, { base: blobs[`${b}.json`].oid, data: content(b) }])),
    modules: content('contents').practitioner.length,
    files: Object.fromEntries(Object.keys(FILES).map((kind) => [kind, (repo[kind]?.entries ?? []).map((e) => e.name)])),
    cancellation: [...(repo.terms?.text ?? '').matchAll(/\{\s*deadline:\s*(.+?),\s*share:\s*(.+?)\s*\}/g)].map((m) => `${m[1]}: ${m[2]} der Gesamtkosten`),
    history: repo.ref.target.history.nodes.filter((c) => c.messageHeadline.startsWith(SUBJECT_PREFIX)).slice(0, 5)
      .map((c) => ({ commit: c.oid, text: c.messageHeadline.slice(SUBJECT_PREFIX.length), time: c.committedDate })),
  };
}
const LIST = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    materials: object(expression: "${PDF_BRANCH}:materials") { ... on Tree { entries { name object { ... on Blob { byteSize } } } } }
  }
}`;
function documentAccess(access) {
  if (!access.documents) throw new GitHubError('No access to the documents', 'github');
  return { api: access.api, ...access.documents };
}
const materials = safely(async (access) => {
  const source = documentAccess(access);
  const [owner, name] = source.repo.split('/');
  const entries = (await graphql(source, LIST, { owner, name })).data?.repository?.materials?.entries;
  if (!entries) throw new GitHubError(`No materials on the branch ${PDF_BRANCH}`, 'github');
  return { ok: true, list: entries.filter((e) => e.name.endsWith('.pdf')).map((e) => ({ name: e.name, size: e.object.byteSize }))
    .sort((a, b) => titleOf(a.name).localeCompare(titleOf(b.name), 'de', { numeric: true })) };
});
export const load = safely(async (access) => {
  const [content, list] = await Promise.all([read(access), materials(access)]);
  return { ok: true, ...content, materials: list };
});
const fetchFile = async (access, path, branch) => {
  const r = await request(access, `/repos/${access.repo}/contents/${path}?ref=${branch}`, {}, 'application/vnd.github.raw+json');
  return { ok: true, content: new Uint8Array(await r.arrayBuffer()) };
};
const documentFile = safely(async (access, path) => fetchFile(documentAccess(access), path, PDF_BRANCH));
export const pressFile = safely(async (access, kind, name) => fetchFile(access, `${FILES[kind].folder}/${name}`, BRANCH));
export const template = (access, name) => documentFile(access, `template/${name}.pdf`);
export const material = (access, name) => documentFile(access, `materials/${encodeURIComponent(name)}`);
function compareFiles(value, previous, files, picked) {
  const added = [], removed = [], errors = {}, after = {};
  for (const [kind, { folder }] of Object.entries(FILES)) {
    const mentioned = new Set(value.articles.map((a) => a[kind]).filter(Boolean));
    for (const name of mentioned) {
      if (files[kind].includes(name)) continue;
      const { content } = picked[kind][name];
      const message = fileError(kind, content);
      if (message) errors[`articles.${value.articles.findIndex((a) => a[kind] === name)}.${kind}`] = message;
      added.push({ path: `${folder}/${name}`, content });
    }
    const dropped = files[kind].filter((name) => !mentioned.has(name) && previous.articles.some((a) => a[kind] === name));
    removed.push(...dropped.map((name) => ({ path: `${folder}/${name}` })));
    after[kind] = [...new Set([...files[kind], ...mentioned])].filter((name) => !dropped.includes(name));
  }
  return { added, removed, errors, after };
}
const WRITE = `mutation($input: CreateCommitOnBranchInput!, $path: String!) {
  createCommitOnBranch(input: $input) { commit { oid committedDate file(path: $path) { oid } } }
}`;
export const save = safely(async (access, { section, base, data, picked }) => {
  const { head, modules, files, sections: { [section]: previous } } = await read(access);
  if (previous.base !== base) return { ok: false, kind: 'stale' };
  const { value, errors } = validate(section, data, { previous: previous.data, modules, files: allFiles(files, picked) });
  if (Object.keys(errors).length) return { ok: false, kind: 'invalid', errors };
  const d = section === 'press' ? compareFiles(value, previous.data, files, picked) : { added: [], removed: [], errors: {}, after: files };
  if (Object.keys(d.errors).length) return { ok: false, kind: 'invalid', errors: d.errors };
  const path = `${DATA_FOLDER}/${section}.json`;
  const text = `${SECTIONS[section].title} geändert`;
  const { data: result, errors: apiErrors = [] } = await graphql(access, WRITE, {
    path,
    input: {
      branch: { repositoryNameWithOwner: access.repo, branchName: BRANCH },
      expectedHeadOid: head,
      message: { headline: SUBJECT_PREFIX + text },
      fileChanges: {
        additions: [{ path, content: new TextEncoder().encode(JSON.stringify(value, null, 2) + '\n') }, ...d.added]
          .map((x) => ({ path: x.path, contents: base64(x.content) })),
        deletions: d.removed,
      },
    },
  });
  if (apiErrors.some((f) => f.type === 'STALE_DATA')) return { ok: false, kind: 'stale' };
  const commit = result?.createCommitOnBranch?.commit;
  if (!commit) throw new GitHubError(apiErrors[0]?.message ?? 'Commit failed', apiErrors.some((f) => f.type === 'FORBIDDEN') ? 'github' : 'failure');
  return { ok: true, base: commit.file.oid, data: value, files: d.after, entry: { commit: commit.oid, text, time: commit.committedDate } };
});
export const status = safely(async (access, commit) => {
  const latestRun = async (filter) => (await json(access, `/repos/${access.repo}/actions/runs?${filter}&per_page=1`)).workflow_runs[0];
  let run = await latestRun(`head_sha=${commit}`);
  if (run?.status === 'completed' && run.conclusion !== 'success') run = await latestRun(`branch=${BRANCH}`);
  return { ok: true, status: run?.status !== 'completed' ? 'running' : run.conclusion === 'success' ? 'online' : 'failed' };
});
