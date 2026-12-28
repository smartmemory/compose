/** What an honest page does before it answers a gate: read the gate and name the version it shows. Any other request is left as it is. */
export async function withGateVersion(port, url, body) {
  const gate = /^(\/api\/vision\/gates\/[^/]+)\/resolve$/.exec(url)?.[1];
  if (!gate || !body || Object.hasOwn(body, 'reviewVersion')) return body;
  const { reviewVersion } = await (await fetch(`http://127.0.0.1:${port}${gate}`, { headers: { Connection: 'close' } })).json();
  return reviewVersion ? { ...body, reviewVersion } : body;
}
