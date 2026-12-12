import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw, TriangleAlert } from 'lucide-react';
import { EmptyState } from './EmptyState';
import { describeFirestoreError } from '../../services/firestoreErrors';

interface Props {
  children: ReactNode;
  onRetry: () => void;
}

interface State {
  error: Error | null;
}

/**
 * Atrapa errores inesperados de una vista (por ejemplo, cuando la tableta
 * pierde la red justo al abrir una pestaña) y muestra una pantalla de
 * recuperación en vez de dejar la aplicación en blanco.
 */
export class ViewErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Error en la vista:', error, info.componentStack);
  }

  private retry = () => {
    this.setState({ error: null });
    this.props.onRetry();
  };

  render() {
    if (this.state.error) {
      return (
        <div className="ui-card">
          <EmptyState
            icon={TriangleAlert}
            tone="error"
            title="Esta pantalla no se pudo mostrar"
            description={describeFirestoreError(this.state.error)}
            actions={[
              { label: 'Reintentar', icon: RefreshCw, onClick: this.retry },
              { label: 'Recargar página', variant: 'ghost', onClick: () => window.location.reload() }
            ]}
          />
        </div>
      );
    }
    return this.props.children;
  }
}
