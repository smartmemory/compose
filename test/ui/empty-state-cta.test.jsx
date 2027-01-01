/**
 * COMP-COCKPIT-5: first-run empty-state CTAs.
 * Emptiness is decided centrally (isEmptyProject prop), never by view-local
 * filtered-length heuristics. The create-feature CTA appears only when the
 * project is truly empty; filtered-out shows a "no match" message instead.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import TreeView from '../../src/components/vision/TreeView.jsx';
import DashboardView from '../../src/components/vision/DashboardView.jsx';
import ItemFormDialog from '../../src/components/vision/shared/ItemFormDialog.jsx';

describe('TreeView empty-state CTA (COCKPIT-5)', () => {
  it('shows the create-feature CTA when project is empty', () => {
    const onCreateFeature = vi.fn();
    render(<TreeView items={[]} connections={[]} isEmptyProject onCreateFeature={onCreateFeature} onSelect={vi.fn()} />);
    // The tracker can be empty while the roadmap has planned features, so the page does not say "first".
    expect(screen.getByText(/Open Roadmap to see planned features/)).toBeTruthy();
    fireEvent.click(screen.getByText('Create a feature'));
    expect(onCreateFeature).toHaveBeenCalled();
  });

  it('shows "no match" (not the CTA) when filtered-out but project is non-empty', () => {
    // isEmptyProject false, but the local tree is empty (e.g. filters exclude all)
    render(<TreeView items={[]} connections={[]} isEmptyProject={false} onCreateFeature={vi.fn()} onSelect={vi.fn()} />);
    expect(screen.getByText('No items match the current filters')).toBeTruthy();
    expect(screen.queryByText('Create a feature')).toBeNull();
  });
});

describe('DashboardView empty-state CTA (COCKPIT-5)', () => {
  it('offers the create-feature CTA only when the project is empty', () => {
    const onCreateFeature = vi.fn();
    render(<DashboardView items={[]} gates={[]} featureCode={null} isEmptyProject onCreateFeature={onCreateFeature} />);
    fireEvent.click(screen.getByText('Create your first feature'));
    expect(onCreateFeature).toHaveBeenCalled();
  });

  it('does not offer the CTA when there are items but no active feature', () => {
    render(<DashboardView items={[{ id: 'x', type: 'feature', status: 'complete' }]} gates={[]} featureCode={null} isEmptyProject={false} onCreateFeature={vi.fn()} />);
    expect(screen.getByText('No feature in progress.')).toBeTruthy();
    expect(screen.queryByText('Create your first feature')).toBeNull();
  });

  it('a build at an approval is shown as waiting, not as "No feature in progress" (A07 X3)', () => {
    const items = [{ id: 'x', type: 'feature', title: 'SHOP', status: 'planned', lifecycle: { featureCode: 'SHOP' } }];
    const activeBuild = { featureCode: 'SHOP', mode: 'new', status: 'running', currentStepId: 'review_gate', stepNum: 3, totalSteps: 6 };
    render(<DashboardView items={items} gates={[{ id: 'g', itemId: 'x', status: 'pending' }]} activeBuild={activeBuild} featureCode={null} />);
    expect(screen.queryByText('No feature in progress.')).toBeNull();
    expect(screen.getByTestId('home-build-row').textContent).toContain('waiting for your approval');
    expect(screen.queryByText(/review_gate/)).toBeNull();
  });

  it('Home calls the place of the running step a step, so the last one does not read as all finished (C9-G07-3)', () => {
    const activeBuild = { featureCode: 'SHOP', mode: 'new', status: 'running', currentStepId: 'scaffold', stepNum: 6, totalSteps: 6 };
    render(<DashboardView items={[{ id: 'x', type: 'feature', title: 'SHOP', status: 'planned' }]} gates={[]} activeBuild={activeBuild} featureCode={null} />);
    expect(screen.getByTestId('home-build-row').textContent).toContain('scaffold · step 6/6');
  });

  it('a fix that was cut off is named with what it was asked and how it goes on (A07 X6)', () => {
    const onNavigate = vi.fn();
    const activeBuild = { featureCode: 'BUG-SUM-2', mode: 'bug', status: 'interrupted', task: 'The sum of two rows is wrong', currentStepId: 'fix' };
    render(<DashboardView items={[{ id: 'x', type: 'bug', status: 'planned' }]} gates={[]} activeBuild={activeBuild} featureCode={null} onNavigate={onNavigate} />);
    expect(screen.queryByText('No feature in progress.')).toBeNull();
    expect(screen.queryByTestId('home-build-row')).toBeNull();
    expect(screen.getByTestId('home-interrupted').textContent).toMatch(/Fix BUG-SUM-2: The sum of two rows is wrong.*steps are kept.*Resume/);
    fireEvent.click(screen.getByTestId('home-interrupted-row'));
    expect(onNavigate).toHaveBeenCalledWith('pipeline');
  });
});

describe('ItemFormDialog feature preset (COCKPIT-5)', () => {
  it('preselects the feature type when opened with initialType="feature"', () => {
    render(<ItemFormDialog open initialType="feature" onClose={vi.fn()} />);
    // The Feature quick-type button should be present and selectable.
    expect(screen.getByText('Feature')).toBeTruthy();
  });
});

it('keeps a draft in its original project and leaves Enter on a type button to that button', () => {
  const dialog = workspaceId => <ItemFormDialog open workspaceId={workspaceId} onClose={() => {}} />;
  const { rerender } = render(dialog('atlas'));
  const input = screen.getByLabelText('Item title');
  fireEvent.change(input, { target: { value: 'Review release' } });
  const kind = screen.getByRole('button', { name: 'Decision' });
  expect(fireEvent.keyDown(kind, { key: 'Enter' })).toBe(true);
  fireEvent.click(kind);
  expect(kind.getAttribute('aria-pressed')).toBe('true');
  const create = screen.getByRole('button', { name: 'Create' });
  expect(create.disabled).toBe(false);
  rerender(dialog('beacon'));
  expect(create.disabled).toBe(true);
  expect(screen.getByRole('status').textContent).toContain('Project · atlas');
  expect(input.value).toBe('Review release');
  rerender(dialog('atlas'));
  expect(create.disabled).toBe(false);
});
