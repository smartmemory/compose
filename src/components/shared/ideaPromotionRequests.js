// Both forms send the reviewed code and digest together. Older API callers
// may omit the digest, so a missing review must stop here before any POST.
export function ideaPromotionRequests(request, refresh) {
  const send = (id, suffix, body) => request(
    `/api/ideabox/ideas/${encodeURIComponent(id)}/promote${suffix}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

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
