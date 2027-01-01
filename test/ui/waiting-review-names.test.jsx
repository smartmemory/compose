/**
 * The phone's message and the cockpit's bottom strip name an item for a design review only when that item can be told to be
 * its feature. Real review writer and items.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { designReviewRecords } from '../helpers/design-review-fixture.js';
import { deriveEntries } from '../../src/components/cockpit/opsStripLogic.js';
import useMonitorEvents from '../../src/mobile/hooks/useMonitorEvents.js';

const alpha = { title: 'Alpha', featureCode: 'AX-1' };
const beta = { title: 'Beta', featureCode: 'AX-1' };
afterEach(cleanup);

const strip = ({ gates, items }) => deriveEntries({ activeBuild: null, gates, items, recentErrors: [] }).map((entry) => entry.label);

/** What the phone says when the review arrives while it is open. */
function phone({ gates, items }) {
  const said = [];
  const hear = (event) => said.push(event.detail.message);
  window.addEventListener('compose:notify', hear);
  const { rerender } = renderHook((props) => useMonitorEvents(props), { initialProps: { active: null, gates: [], items } });
  rerender({ active: null, gates, items });
  window.removeEventListener('compose:notify', hear);
  return said;
}

describe('whose design review waits', () => {
  it('names nobody once a second item records the code, and still says that one waits', async () => {
    // The review is attached to Alpha while Alpha is the only AX-1; Beta is filed with the same code afterwards.
    const records = await designReviewRecords([beta], { before: [alpha] });
    expect(records.gates[0].itemId).toBe(records.items.find((item) => item.title === 'Alpha').id);
    expect({ strip: strip(records), phone: phone(records) }).toEqual({
      strip: ['Review Design'], phone: ['A gate needs your answer. Open Agents.'] });
  });

  it('names the item when it is the only one with the code', async () => {
    const records = await designReviewRecords([], { before: [alpha] });
    expect(strip(records)).toEqual(['Review Design — Alpha']);
    expect(phone(records)).toEqual(['Gate pending: Alpha']);
  });

  it('names the item of a review opened before it was filed', async () => {
    const records = await designReviewRecords([alpha]);
    expect(records.gates[0].itemId).toBeNull();
    expect({ strip: strip(records), phone: phone(records) }).toEqual({ strip: ['Review Design — Alpha'], phone: ['Gate pending: Alpha'] });
  });
});
