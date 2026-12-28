// Both forms send the reviewed code and digest together. Older API callers
// may omit the digest, so a missing review must stop here before any POST.
export const NOT_ALLOWED = 'This device may not change the project, so nothing was promoted. On a phone, pair it again from Compose on the computer, then promote the idea.';

/** A refusal of the device itself is said in words a person can act on. Every other failure keeps its own reason. */
function refusedDevice(error) {
  if (error?.status !== 401 && error?.status !== 403) throw error;
  console.warn('[ideas] promotion refused:', error.status, error.message);
  throw Object.assign(new Error(NOT_ALLOWED), { status: error.status });
}

export function ideaPromotionRequests(request, refresh) {
  const send = (id, suffix, body) => request(
    `/api/ideabox/ideas/${encodeURIComponent(id)}/promote${suffix}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(refusedDevice);

  return {
    previewPromotion: (id, featureCode) => send(id, '/preview', { featureCode }),
    async promoteIdea(id, featureCode, digest) {
      if (!digest || !featureCode) throw new Error('Review the destination first.');
      const result = await send(id, '', { featureCode, digest });
      await refresh();
      return result;
    },
  };
}
