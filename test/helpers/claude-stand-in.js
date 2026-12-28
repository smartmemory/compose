/**
 * A stand-in for Claude that behaves as the SDK's session does where Compose relies on it: asked for its settings it gives the
 * ones it was started with, and in a protected run its prompt arrives as messages, only after that answer was accepted.
 * `answer({ prompt, options })` gets the prompt as text and gives the messages of the run.
 */
export function claudeStandIn(answer) {
  return ({ prompt, options }) => {
    const session = (async function* () {
      if (typeof prompt === 'string') { yield* answer({ prompt, options }); return; }
      let text;
      for await (const message of prompt) text = message.message.content.map(part => part.text).join('');
      if (text !== undefined) yield* answer({ prompt: text, options });
    })();
    session.getSettings = async () => ({ effective: { sandbox: structuredClone(options?.sandbox) }, sources: [] });
    session.close = () => {};
    return session;
  };
}
