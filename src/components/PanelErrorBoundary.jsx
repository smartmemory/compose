import React from 'react';

export default class PanelErrorBoundary extends React.Component {
  state = { error: null, view: this.props.view };

  // A healthy view can share state with its neighbors. Only clear the old
  // failure when the user navigates, without keying the entire content tree.
  static getDerivedStateFromProps({ view }, state) {
    return state.view !== view ? { view, error: null } : null;
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div
          role="alert"
          className="w-full h-full flex flex-col items-center justify-center gap-3 p-4"
          style={{ background: 'hsl(var(--background))', color: 'hsl(var(--muted-foreground))' }}
        >
          <div
            className="text-xs uppercase tracking-wider font-semibold"
            style={{ color: 'hsl(var(--destructive))' }}
          >
            {this.props.zone ? `${this.props.zone} crashed` : 'panel crashed'}
          </div>
          <div className="text-[11px] max-w-[300px] text-center opacity-70 font-mono">
            {String(this.state.error?.message ?? 'Unable to display this panel.').slice(0, 120)}
          </div>
          <button
            type="button"
            className="mt-2 px-3 py-2 text-sm rounded border"
            style={{ borderColor: 'hsl(var(--border))', color: 'hsl(var(--foreground))' }}
            onClick={() => this.setState({ error: null })}
          >
            Retry panel
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
