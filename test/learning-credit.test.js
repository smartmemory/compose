// The page and the service give a result to a text by the same rule. The counts beside the offers have to follow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creditedReading } from '../lib/learning-credit.js';
import { laneEvidence } from '../src/lib/laneLessons.js';

const at = minute => `2026-12-20T10:${String(minute).padStart(2,'0')}:00.000Z`;
const offer = (revisionId,runId,offered,ended,outcome) =>
  ({clusterId:'c',revisionId,runId,stepId:'plan',offeredAt:at(offered),at:at(ended),outcome});
const tally = (held,cameBack,unknown) => ({runs:held + cameBack + unknown,held,cameBack,unknown});

function reading() {
  return { revisions:[{revisionId:'one',clusterId:'c',applied:[{at:at(0)}]},{revisionId:'two',clusterId:'c',applied:[{at:at(10)}]}],
    decisions:[], offers:[offer('one','r1',1,2,'held'),offer('one','r2',9,12,'held'),offer('two','r2',11,12,'held')],
    groups:[{revisionId:'one',from:at(1),to:at(11),minKnown:2,offered:tally(2,0,0),without:tally(1,1,0),tooFew:false},
      {revisionId:'two',from:at(11),to:null,minKnown:1,offered:tally(1,0,0),without:tally(1,0,0),tooFew:false}] };
}

test('a retry under a new text leaves the first text unknown, in the offers and in the counts', () => {
  const before = reading(), frozen = structuredClone(before);
  const {offers,groups} = creditedReading(before);
  assert.deepEqual(offers.map(o => [o.runId,o.revisionId,o.outcome,o.uncredited]),
    [['r1','one','held',undefined],['r2','one','unknown',true],['r2','two','held',undefined]]);
  assert.deepEqual(groups[0].offered,tally(1,0,1));
  assert.equal(groups[0].tooFew,true,'one known result is left where two are needed');
  assert.deepEqual(groups[1],before.groups[1]);
  assert.deepEqual(before,frozen,'the reading itself is not changed');
});

test('a lesson withdrawn before the last result gives it no credit, and an older reading without groups still opens', () => {
  const {groups,...old} = reading();
  const {offers} = creditedReading({...old,offers:old.offers.slice(0,1),decisions:[{clusterId:'c',kind:'retire',at:'2026-12-20T10:01:30.000Z'}]});
  assert.deepEqual(offers.map(o => o.outcome),['unknown']);
});

test('the page of one lane gives the same credit', () => {
  const lessons = reading();
  lessons.revisions = lessons.revisions.map(r => ({...r,origins:[]}));
  lessons.groups = lessons.groups.map(g => ({...g,others:[]}));
  const {reading:lane} = laneEvidence({unitIds:['F'],runs:[{id:'r2',featureCode:'F'}],lessons});
  assert.deepEqual(lane.offers.map(o => [o.revisionId,o.outcome]),[['one','unknown'],['two','held']]);
  assert.deepEqual(lane.groups[0].offered,tally(0,0,1));
});
