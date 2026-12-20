import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import InteractiveSessionCard from '../../src/mobile/components/InteractiveSessionCard.jsx';

afterEach(cleanup);

it('preserves an unsent draft during a failed read without offering to start a different session', () => {
  let sent = 0, retries = 0;
  const session = { active: false, sessionId: 'test-session', refresh: () => ++retries, sendMessage: () => ++sent };
  const { rerender } = render(<InteractiveSessionCard session={session}/>);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'unsent draft' } });
  for (const fault of [{error:'Access required'}, {loading:true}]) {
    rerender(<InteractiveSessionCard session={{...session, ...fault}}/>);
    expect(input.disabled).toBe(true);
    expect(screen.getByRole('button', {name:'Send'}).disabled).toBe(true);
    expect(screen.queryByText('ready')).toBeNull();
    expect(screen.queryByText(/test-session/)).toBeNull();
    if (fault.error) fireEvent.click(screen.getByText('Retry'));
    fireEvent.submit(input.form);
  }
  rerender(<InteractiveSessionCard session={session}/>);
  expect(retries).toBe(1);
  expect(sent).toBe(0);
  expect(input.value).toBe('unsent draft');
  expect(input.disabled).toBe(false);
  expect(screen.getByText(/test-session/)).toBeTruthy();
});
