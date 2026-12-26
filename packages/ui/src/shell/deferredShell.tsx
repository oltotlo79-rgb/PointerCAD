import { Component, lazy, Suspense, type ComponentType, type ErrorInfo, type ReactNode } from 'react';
import { t } from '../i18n/t.js';

/**
 * Load one named export of a module on first use. Keeping the wait here means panels that also
 * edit the document (PropertyPanel) contain no await of their own, so `store/documentRequest.test.ts`
 * still watches them for document writes after a wait.
 */
export function deferredExport<K extends string, M extends Readonly<Record<K, ComponentType>>>(
  load: () => Promise<M>, name: K, floating = false,
): ComponentType {
  return deferredShell(async () => ({ default: (await load())[name] }), floating);
}

/** Shows a failed load in place of the plain notice. Once it is taken away, the next opening loads again. */
type FailedView = ComponentType<{ readonly onRetry: () => void }>;

/** Load a workspace panel on first use; a failed chunk must not discard the editor/document. */
export function deferredShell<Props extends object>(
  load: () => Promise<{ readonly default: ComponentType<Props> }>, floating = false, Failed?: FailedView,
): ComponentType<Props> {
  let currentView = lazy(load);
  return class DeferredShell extends Component<Props> {
    override state = { failed: false, View: currentView };

    static getDerivedStateFromError(): { readonly failed: boolean } { return { failed: true }; }

    override componentDidCatch(error: Error, info: ErrorInfo): void {
      console.error('PointerCAD panel loading failed', error, info.componentStack);
    }

    override componentWillUnmount(): void {
      // A failure that was closed, or taken away by a change of document, must not be shown again without a new load.
      if (this.state.failed && Failed !== undefined) this.renew();
    }

    private renew = (): void => {
      // Reopening the panel joins the current retry instead of reviving a rejected lazy load.
      if (this.state.View === currentView) currentView = lazy(load);
    };

    private retry = (): void => {
      this.renew();
      this.setState({ failed: false, View: currentView });
    };

    override render(): ReactNode {
      // A help-loading notice must not become a sixth row in the editor's fixed layout.
      const className = floating ? 'pcad-card pcad-deferred-notice' : 'pcad-card';
      if (this.state.failed && Failed !== undefined) return <Failed onRetry={this.retry} />;
      if (this.state.failed) return <div className={className} role="alert">
        <p>{t('bootstrap.failed')}</p>
        <button type="button" className="pcad-button" title={t('viewport.retry')}
          onClick={this.retry}>{t('viewport.retry')}</button>
      </div>;
      const View = this.state.View;
      return <Suspense fallback={<div className={className} role="status">{t('bootstrap.loading')}</div>}>
        <View {...this.props} />
      </Suspense>;
    }
  };
}
