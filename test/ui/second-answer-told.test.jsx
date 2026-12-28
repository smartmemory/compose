/**
 * A07-X13: an approval was answered on the Stratum page a moment before the answer here. The first answer counts. The
 * alert row goes away with the approval, so the words must be said in a message that outlives the row, on every surface.
 */
import '../helpers/idle-socket.js'; // first: the store connects when it is loaded
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn().mockResolvedValue({ svg: '<svg></svg>' }) } }));
const { default: GateControls } = await import('../../src/components/cockpit/notify/GateControls.jsx');
const { NavigationContext } = await import('../../src/lib/navigation.jsx');
const { runVisionMutation } = await import('../../src/components/vision/shared/visionMutation.js');

const said = [];
const hear = (e) => said.push(e.detail.message);
window.addEventListener('compose:notify', hear);
afterEach(() => { cleanup(); said.length = 0; });

const gate = { id: 'flow-1:review_gate:0', status: 'pending' };
function Row({ answer }) {
  const [open, setOpen] = React.useState(true);
  const nav = {
    gateOf: () => ({ gate, actionable: true }),
    resolveGate: async () => { setOpen(false); return answer; }, // the approval is closed, its row goes
  };
  return <NavigationContext.Provider value={nav}>{open ? <GateControls gateId={gate.id} scope="ws-A" /> : <p>Nothing open</p>}</NavigationContext.Provider>;
}

describe('a second answer to one approval is told so', () => {
  it('in the alert list, after the row is gone', async () => {
    render(<Row answer={{ alreadyResolved: true, status: 'resolved', gateOutcome: 'approve' }} />);
    fireEvent.click(screen.getByTestId('gate-approve'));
    await screen.findByText('Nothing open');
    await waitFor(() => expect(said).toEqual([
      'This approval was already answered (approved). That answer counts, yours was not used.',
    ]));
  });

  it('in the strip at the bottom and the other lists', async () => {
    expect(await runVisionMutation('Approve', async () => ({ alreadyResolved: true, status: 'resolved', gateOutcome: 'kill' }))).toBe(null);
    expect(said).toEqual(['This approval was already answered (killed). That answer counts, yours was not used.']);
  });

  it('an approval that ended without an answer is not called answered', async () => {
    await runVisionMutation('Approve', async () => ({ alreadyResolved: true, status: 'expired' }));
    expect(said).toEqual(['This approval is closed, nobody waits for it any more. Your answer was not used.']);
  });
});
