import { it, expect } from 'vitest';
import { featureBindings, sessionLink } from '../../src/components/vision/sessionFeature.js';

it('resolves one exact feature in confirmed records and explains every unresolved result', () => {
  const item = { id:'a', lifecycle:{featureCode:'TEST-1'} };
  const event = {feature_code:'TEST-1'};
  const entries = featureBindings([item, {id:'b',featureCode:'TEST-10'}]);
  expect(sessionLink(event, entries, true)).toEqual({id:'a',code:'TEST-1'});
  expect(sessionLink(event, entries, false).reason).toMatch(/current project/);
  expect(sessionLink({summary:'TEST-1'}, entries, true).reason).toMatch(/No feature recorded/);
  expect(sessionLink({featureCode:'test-1'}, entries, true).reason).toMatch(/no item in this project yet/);
  expect(sessionLink({...event,featureCode:'TEST-10'}, entries, true).reason).toMatch(/Conflicting/);
  const bound = { ...event, featureItemId: 'a' };
  const duplicate = { id:'b', ...event };
  expect(sessionLink(bound, featureBindings([item,duplicate]), true).id).toBe('a');
  expect(sessionLink(bound, featureBindings([duplicate]), true).reason).toMatch(/missing or changed/);
  expect(sessionLink(bound, featureBindings([item,item]), true).reason).toMatch(/missing or changed/);
  for (const other of [{id:'c',...event}, {...item, featureCode:'TEST-2'}]) {
    const bindings = featureBindings([item, other]);
    expect(sessionLink(event, bindings, true).reason).toMatch(/ambiguous/);
  }
});
