// A score form, drag or triage queue can outlive the record on screen.
// Always use the revision the user acted on, never a later store snapshot.
export async function editIdea(request, refresh, workspace, idea, fields) {
  if (!workspace || !idea.revision) throw Error('Reload this idea to verify the workspace and revision.');
  try {
    const result = await request('/api/ideabox/ideas/' + encodeURIComponent(idea.id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...fields, workspace, revision: idea.revision }),
    });
    await refresh();
    return result;
  } catch (error) {
    if (error.status === 409) await refresh();
    throw error;
  }
}

export async function postComment(request, refresh, id, comment) {
  if (!comment.workspace || !comment.requestKey) throw Error('Reopen the idea in its workspace.');
  const result = await request('/api/ideabox/ideas/' + encodeURIComponent(id) + '/discuss', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(comment),
  });
  if (result?.id !== id || result.requestKey !== comment.requestKey) throw Error('No matching receipt received.');
  await refresh();
  return result;
}

export function newRequestKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

// Each change and the one field it carries besides the workspace and the revision.
const changes = { kill: 'reason', resurrect: null, 'set-aside': 'reason', reopen: null, duplicate: 'of', 'not-duplicate': null };

export async function changeLifecycle(request, refresh, workspace, idea, action, value = '') {
  if (!workspace || !idea?.revision || !Object.hasOwn(changes, action))
    throw Error('Reload this idea to verify the workspace and revision.');
  try {
    const result = await request('/api/ideabox/ideas/' + encodeURIComponent(idea.id) + '/' + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, revision: idea.revision, ...(changes[action] && { [changes[action]]: value }) }),
    });
    if (result?.id !== idea.id) throw Error('No matching receipt received.');
    return result;
  } finally {
    // A missing reply can follow a committed write. Re-read without resending.
    await refresh();
  }
}
