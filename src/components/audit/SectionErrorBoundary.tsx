import { Component, Fragment, type ErrorInfo, type ReactNode } from "react";
import { reportLovableError } from "@/lib/lovable-error-reporting";

type Props = { name: string; children: ReactNode };
type State = { error: Error | null; attempt: number };

/**
 * Isola uma área do portal: um erro dentro dela mostra a mensagem no lugar da área, sem derrubar
 * a página inteira, e permite recomeçar a área do zero.
 */
export class SectionErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, attempt: 0 };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
    reportLovableError(error, { boundary: `section:${this.props.name}` });
  }

  override render() {
    const { error, attempt } = this.state;
    if (!error) return <Fragment key={attempt}>{this.props.children}</Fragment>;
    const where = (error.stack ?? "")
      .split("\n")
      .slice(1, 4)
      .map((l) => l.trim())
      .join(" · ");
    return (
      <div className="panel" role="alert">
        <div className="panel-head">
          <div>
            <div className="panel-title">{this.props.name}: erro ao montar a tela</div>
            <div className="panel-sub">
              O restante do portal continua funcionando. Envie a mensagem abaixo ao suporte do
              portal para corrigir.
            </div>
          </div>
        </div>
        <div className="panel-body">
          <p>
            <b>Mensagem:</b> {error.message || error.name}
          </p>
          {where && (
            <p className="bid-note" style={{ wordBreak: "break-all" }}>
              {where}
            </p>
          )}
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => this.setState((s) => ({ error: null, attempt: s.attempt + 1 }))}
          >
            Recomeçar {this.props.name}
          </button>
        </div>
      </div>
    );
  }
}
