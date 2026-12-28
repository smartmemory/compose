import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import LaneMeasures, { ItemMeasures } from '../../src/components/cockpit/process/LaneMeasures.jsx';

afterEach(cleanup);
const none = { known:0, none:0, unreadable:0 };
const empty = { ...none, total:null, typical:null, least:null, most:null };
const nothing = { minKnown:5, firstReview:{...none,clean:null,share:null}, fixRounds:empty, gate:empty, models:{}, modelMissing:0 };
const row = (lane, count, measures) => ({ lane, window:{ count, measures } });

describe('quality, rework and gate time of two lanes', () => {
  it('shows the sample beside a perfect result and no share below the smallest sample', () => {
    render(<LaneMeasures rows={[
      row('alpha', 0, nothing),
      row('beta', 2, { ...nothing, firstReview:{known:1,none:1,unreadable:0,clean:1,share:null},
        fixRounds:{known:1,none:1,unreadable:0,total:0,typical:null,least:0,most:0},
        gate:{known:1,none:0,unreadable:1,total:30,typical:null,least:30,most:30}, models:{opus:1}, modelMissing:1 }),
    ]}/>);
    const review = within(screen.getByRole('group',{name:'Right at the first review'}));
    expect(review.getByText('no observation')).toBeTruthy();
    expect(review.getByText('1 of 1')).toBeTruthy();
    expect(review.getByText('too few for a share, 5 needed · 1 not recorded')).toBeTruthy();
    const gate = within(screen.getByRole('group',{name:'Gate time per item'}));
    expect(gate.getByText('30 min over 1 item')).toBeTruthy();
    expect(gate.getByText('too few for a typical value, 5 needed · 1 unreadable')).toBeTruthy();
    expect(within(screen.getByRole('group',{name:'Fix rounds per item'})).getByText('0 rounds over 1 item')).toBeTruthy();
    expect(screen.getByText(/opus 1 · not recorded 1/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/100 ?%/);
    expect(document.body.textContent).not.toMatch(/better|worse|faster|winner|because/i);
    expect(screen.getByText(/not an effect of the lane/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/do not record the kind of work/);
  });

  it('gives the share and the typical value with their sample from five items on', () => {
    render(<LaneMeasures rows={[
      row('alpha', 11, { ...nothing, firstReview:{known:10,none:1,unreadable:0,clean:8,share:0.8},
        fixRounds:{known:10,none:1,unreadable:0,total:9,typical:1,least:0,most:3},
        gate:{known:10,none:1,unreadable:0,total:200,typical:12.5,least:3,most:60} }),
      row('beta', 3, { ...nothing, firstReview:{known:0,none:3,unreadable:0,clean:null,share:null}, fixRounds:{...empty,none:3}, gate:{...empty,none:3} }),
    ]}/>);
    expect(screen.getByText('80 % (8 of 10)')).toBeTruthy();
    expect(screen.getByText('typical 1, from 0 to 3')).toBeTruthy();
    expect(screen.getByText('typical 12.5 min, from 3 to 60')).toBeTruthy();
    expect(screen.getAllByText('10 items · 1 not recorded').length).toBe(2);
    expect(screen.getAllByText('unknown').length).toBe(3);
    expect(screen.getAllByText('3 not recorded').length).toBe(3);
  });

  it('names what one work item added, and what is unknown about it', () => {
    render(<ItemMeasures measures={{ firstReview:{value:'not_clean',missing:null}, fixRounds:{value:null,missing:'none'}, gate:{value:null,missing:'unreadable'}, model:null }}/>);
    expect(screen.getByText('First review: sent back')).toBeTruthy();
    expect(screen.getByText('Fix rounds: not recorded')).toBeTruthy();
    expect(screen.getByText('Gate: unreadable')).toBeTruthy();
    expect(screen.getByText('Kind of work: unknown')).toBeTruthy();
    cleanup();
    const nothing = { value:null, missing:'none' };
    render(<ItemMeasures measures={{ firstReview:nothing, fixRounds:nothing, gate:nothing, model:null, kind:'doc' }}/>);
    expect(screen.getByText('Kind of work: Documents')).toBeTruthy();
  });

  it('draws nothing for a reading made before these figures', () => {
    const { container } = render(<><LaneMeasures rows={[row('a',1,undefined),row('b',1,undefined)]}/><ItemMeasures/></>);
    expect(container.textContent).toBe('');
  });
});
