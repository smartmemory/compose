// C9-G02-1: Radix wraps a scroll area's content in a `display: table` element, which takes the width of
// its longest unbroken line. A side panel then grows past its window edge and cuts what it shows.
// jsdom has no layout, so this pins the override; the widths are measured in the packaged app.
import React from 'react';
import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { ScrollArea } from '../../src/components/ui/scroll-area.jsx';
import DesignSidebar from '../../src/components/vision/DesignSidebar.jsx';
import ResearchTab from '../../src/components/vision/ResearchTab.jsx';

describe('lines in a flex box inside a scroll area', () => {
  // Such a line is as wide as its longest word unless it is held to its box; only then can the word wrap.
  const word = 'w'.repeat(200);
  it('holds a design decision to the sidebar', () => {
    const { getByTestId } = render(<DesignSidebar decisions={[{ question: word, selectedOption: { title: 'a' } }]} />);
    expect(getByTestId('design-decision').className).toContain('[&>*]:max-w-full');
  });
  it('lets a research topic shrink', () => {
    const { getByText } = render(<ResearchTab topicOutline={[{ title: word }]} />);
    expect(getByText(word).className).toContain('min-w-0');
  });
});

describe('ScrollArea', () => {
  it('keeps its content no wider than itself', () => {
    const { getByText } = render(<ScrollArea><p>{'x'.repeat(200)}</p></ScrollArea>);
    const viewport = getByText('x'.repeat(200)).closest('[data-radix-scroll-area-viewport]');
    expect(viewport.firstElementChild.style.display).toBe('table');
    expect(viewport.className).toContain('[&>div]:!block');
    // a word without spaces wraps instead of running out of the panel
    expect(viewport.className.split(' ')).toContain('break-words');
  });
});
