import { TriangleAlertIcon } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

interface Props {
  children: ReactNode;
  /** Changing this resets the boundary (e.g. when switching tabs). */
  resetKey?: string;
  label?: string;
}

interface State {
  error: Error | null;
  resetKey?: string;
}

/** Keeps a crash in one area (a viewer tab, the library) from blanking the whole window. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.resetKey ? { error: null, resetKey: props.resetKey } : null;
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[${this.props.label ?? "app"}]`, error, info.componentStack);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <TriangleAlertIcon className="size-8 text-destructive" aria-hidden />
        <div className="space-y-1">
          <h2 className="font-medium">{t("errorBoundary.title")}</h2>
          <p className="max-w-md text-sm text-muted-foreground">{error.message}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => this.setState({ error: null })}>
            {t("errorBoundary.tryAgain")}
          </Button>
          <Button variant="ghost" onClick={() => window.location.reload()}>
            {t("errorBoundary.reload")}
          </Button>
        </div>
      </div>
    );
  }
}
